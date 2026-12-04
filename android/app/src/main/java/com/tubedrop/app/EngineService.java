package com.tubedrop.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.MediaScannerConnection;
import android.os.Build;
import android.os.Environment;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;

import com.yausername.ffmpeg.FFmpeg;
import com.yausername.youtubedl_android.YoutubeDL;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.net.HttpURLConnection;
import java.net.ServerSocket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayDeque;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Keeps the download engine alive.
 *
 * The engine is the same Python code as the PC version. This service unpacks Python and
 * ffmpeg on first run, starts the engine as a separate process, restarts it if it stops,
 * and shows a notification so Android lets downloads continue while the app is in the
 * background.
 */
public class EngineService extends Service {

    private static final String TAG = "TubeDrop";
    private static final String CHANNEL = "engine";
    private static final int NOTIFICATION_ID = 1;
    private static final int RESTART_EXIT_CODE = 42;
    private static final String READY_PREFIX = "TUBEDROP READY ";

    public static final String STATE_STARTING = "starting";
    public static final String STATE_READY = "ready";
    public static final String STATE_FAILED = "failed";

    // Read by MainActivity, which polls these while it waits for the engine.
    public static volatile String state = STATE_STARTING;
    public static volatile String status = "Starting…";
    public static volatile String failure = "";
    public static volatile int port = 0;
    public static volatile String token = "";
    public static volatile String sharedDir = "";
    public static volatile String privateDir = "";

    private final ArrayDeque<String> recentOutput = new ArrayDeque<>();
    private final Set<String> scannedJobs = new HashSet<>();
    private boolean baselineTaken;
    private volatile boolean stopping;
    private volatile Process process;
    private PowerManager.WakeLock wakeLock;

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
        Notification first = buildNotification("Starting…");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, first, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(NOTIFICATION_ID, first);
        }

        byte[] random = new byte[24];
        new SecureRandom().nextBytes(random);
        StringBuilder hex = new StringBuilder();
        for (byte b : random) hex.append(String.format("%02x", b));
        token = hex.toString();

        File shared = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "TubeDrop");
        File external = getExternalFilesDir(null);
        File own = new File(external != null ? external : getFilesDir(), "TubeDrop");
        sharedDir = shared.getAbsolutePath();
        privateDir = own.getAbsolutePath();

        PowerManager power = (PowerManager) getSystemService(Context.POWER_SERVICE);
        wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "TubeDrop:downloads");
        wakeLock.setReferenceCounted(false);

        state = STATE_STARTING;
        failure = "";
        new Thread(this::supervise, "engine-supervisor").start();
        new Thread(this::watch, "engine-watcher").start();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        return START_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    /** Android 15 limits how long this kind of service may run each day. Stop cleanly when told. */
    @Override
    public void onTimeout(int startId, int fgsType) {
        stopSelf();
    }

    @Override
    public void onDestroy() {
        stopping = true;
        Process running = process;
        if (running != null) running.destroy();
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        state = STATE_STARTING;
        status = "Starting…";
        port = 0;
        super.onDestroy();
    }

    // ------------------------------------------------------------------ engine lifecycle

    private void supervise() {
        try {
            setStatus("Unpacking the download engine. This happens only once.");
            YoutubeDL.getInstance().init(getApplicationContext());
            FFmpeg.getInstance().init(getApplicationContext());
            File payload = unpackPayload();

            int enginePort = freePort();
            int quickFailures = 0;
            while (!stopping) {
                setStatus("Starting the download engine…");
                long started = SystemClock.elapsedRealtime();
                int exitCode = runEngine(payload, enginePort);
                if (stopping) break;

                state = STATE_STARTING;
                port = 0;
                if (exitCode == RESTART_EXIT_CODE) {   // the engine asked for a restart after updating itself
                    quickFailures = 0;
                    continue;
                }
                Log.w(TAG, "engine stopped with code " + exitCode);
                if (SystemClock.elapsedRealtime() - started < 20_000) {
                    quickFailures++;
                    enginePort = freePort();   // the old port may be what it tripped over
                } else {
                    quickFailures = 0;
                }
                if (quickFailures >= 3) {
                    fail("The download engine keeps stopping (code " + exitCode + ").\n\n" + recent());
                    return;
                }
                SystemClock.sleep(1500);
            }
        } catch (Throwable problem) {
            StringWriter trace = new StringWriter();
            problem.printStackTrace(new PrintWriter(trace));
            fail("The download engine could not be set up.\n\n" + trace);
        }
    }

    /** Starts the Python engine and blocks until it exits. Returns its exit code. */
    private int runEngine(File payload, int enginePort) throws IOException, InterruptedException {
        File nativeDir = new File(getApplicationInfo().nativeLibraryDir);
        File packages = new File(getNoBackupFilesDir(), "youtubedl-android/packages");
        File pythonHome = new File(packages, "python/usr");
        File ffmpegLibs = new File(packages, "ffmpeg/usr/lib");
        File data = new File(getFilesDir(), "data");
        //noinspection ResultOfMethodCallIgnored
        data.mkdirs();

        ProcessBuilder builder = new ProcessBuilder(
                new File(nativeDir, "libpython.so").getAbsolutePath(), "-u", "-m", "app.mobile_boot");
        builder.directory(payload);
        builder.redirectErrorStream(true);

        Map<String, String> env = builder.environment();
        // The same environment the Python package's own launcher sets up.
        env.put("LD_LIBRARY_PATH", new File(pythonHome, "lib").getAbsolutePath() + ":" + ffmpegLibs.getAbsolutePath());
        env.put("SSL_CERT_FILE", new File(pythonHome, "etc/tls/cert.pem").getAbsolutePath());
        env.put("PYTHONHOME", pythonHome.getAbsolutePath());
        env.put("PATH", System.getenv("PATH") + ":" + nativeDir.getAbsolutePath());
        env.put("HOME", getFilesDir().getAbsolutePath());
        env.put("TMPDIR", getCacheDir().getAbsolutePath());
        // Where our own code and its libraries were unpacked.
        env.put("PYTHONPATH", payload.getAbsolutePath() + ":" + new File(payload, "site-packages").getAbsolutePath());
        env.put("PYTHONIOENCODING", "utf-8");
        env.put("PYTHONUNBUFFERED", "1");
        // Settings read by app/mobile_boot.py and app/downloader.py.
        env.put("TUBEDROP_PLATFORM", "android");
        env.put("TUBEDROP_PORT", String.valueOf(enginePort));
        env.put("TUBEDROP_TOKEN", token);
        env.put("TUBEDROP_DATA_DIR", data.getAbsolutePath());
        env.put("TUBEDROP_DOWNLOAD_DIR", sharedDir);
        env.put("TUBEDROP_DOWNLOAD_FALLBACK", privateDir);
        env.put("TUBEDROP_FFMPEG", new File(nativeDir, "libffmpeg.so").getAbsolutePath());
        env.put("TUBEDROP_QUICKJS", new File(nativeDir, "libqjs.so").getAbsolutePath());

        Process started = builder.start();
        process = started;
        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(started.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                Log.i(TAG, line);
                remember(line);
                if (line.startsWith(READY_PREFIX)) {
                    port = Integer.parseInt(line.substring(READY_PREFIX.length()).trim());
                    state = STATE_READY;
                    setStatus("Ready");
                }
            }
        }
        int code = started.waitFor();
        process = null;
        return code;
    }

    /** Copies the bundled Python code out of the APK the first time, and again after an app update. */
    private File unpackPayload() throws IOException {
        File target = new File(getFilesDir(), "payload");
        File marker = new File(target, ".version");
        String wanted = readAsset("payload.version").trim();
        if (marker.isFile() && wanted.equals(readFile(marker).trim())) return target;

        deleteRecursively(target);
        if (!target.mkdirs()) throw new IOException("Could not create " + target);
        String root = target.getCanonicalPath() + File.separator;
        byte[] buffer = new byte[64 * 1024];
        try (ZipInputStream zip = new ZipInputStream(getAssets().open("payload.zip"))) {
            ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                File out = new File(target, entry.getName());
                // Refuse any entry that would land outside the target folder.
                if (!out.getCanonicalPath().startsWith(root)) throw new IOException("Bad entry: " + entry.getName());
                if (entry.isDirectory()) {
                    //noinspection ResultOfMethodCallIgnored
                    out.mkdirs();
                    continue;
                }
                File parent = out.getParentFile();
                if (parent != null) //noinspection ResultOfMethodCallIgnored
                    parent.mkdirs();
                try (OutputStream stream = new FileOutputStream(out)) {
                    int read;
                    while ((read = zip.read(buffer)) > 0) stream.write(buffer, 0, read);
                }
            }
        }
        try (OutputStream stream = new FileOutputStream(marker)) {   // written last, so a half copy is redone
            stream.write(wanted.getBytes(StandardCharsets.UTF_8));
        }
        return target;
    }

    // ------------------------------------------------------------------ watching downloads

    /** Every few seconds: update the notification, keep the phone awake while busy, index new files. */
    private void watch() {
        while (!stopping) {
            SystemClock.sleep(3000);
            if (!STATE_READY.equals(state) || port == 0) continue;
            try {
                JSONObject snapshot = new JSONObject(get("/api/jobs"));
                JSONObject stats = snapshot.getJSONObject("stats");
                int active = stats.getInt("active");
                int queued = stats.getInt("queued");
                boolean busy = active + queued > 0;

                if (busy && !wakeLock.isHeld()) wakeLock.acquire(6 * 60 * 60 * 1000L);
                if (!busy && wakeLock.isHeld()) wakeLock.release();
                setStatus(busy ? "Downloading " + active + (queued > 0 ? " · " + queued + " waiting" : "") : "Ready");

                indexFinished(snapshot.getJSONArray("jobs"));
            } catch (Exception ignored) {
                // The engine is still loading or restarting. Try again on the next round.
            }
        }
    }

    /** Tells Android about newly finished files, so they show up in music, gallery and file apps. */
    private void indexFinished(JSONArray jobs) throws Exception {
        for (int i = 0; i < jobs.length(); i++) {
            JSONObject job = jobs.getJSONObject(i);
            if (!"done".equals(job.optString("status"))) continue;
            String id = job.optString("id");
            if (!scannedJobs.add(id) || !baselineTaken) continue;   // history from before this start is skipped
            String path = job.optString("filepath", "");
            if (!path.isEmpty() && new File(path).isFile()) {
                MediaScannerConnection.scanFile(getApplicationContext(), new String[]{path}, null, null);
            }
        }
        baselineTaken = true;
    }

    private String get(String path) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL("http://127.0.0.1:" + port + path).openConnection();
        connection.setConnectTimeout(2000);
        connection.setReadTimeout(5000);
        connection.setRequestProperty("Cookie", "td_token=" + token);
        try {
            if (connection.getResponseCode() != 200) throw new IOException("status " + connection.getResponseCode());
            try (InputStream in = connection.getInputStream()) {
                return new String(readAll(in), StandardCharsets.UTF_8);
            }
        } finally {
            connection.disconnect();
        }
    }

    // ------------------------------------------------------------------ small helpers

    private synchronized void remember(String line) {
        recentOutput.addLast(line);
        while (recentOutput.size() > 40) recentOutput.removeFirst();
    }

    private synchronized String recent() {
        return recentOutput.isEmpty() ? "(the engine printed nothing)" : String.join("\n", recentOutput);
    }

    private void fail(String message) {
        Log.e(TAG, message);
        failure = message;
        state = STATE_FAILED;
        setStatus("Engine problem. Open TubeDrop for details.");
    }

    private void setStatus(String text) {
        if (text.equals(status)) return;
        status = text;
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.notify(NOTIFICATION_ID, buildNotification(text));
    }

    private void createChannel() {
        NotificationChannel channel = new NotificationChannel(
                CHANNEL, getString(R.string.channel_name), NotificationManager.IMPORTANCE_LOW);
        channel.setDescription(getString(R.string.channel_description));
        channel.setShowBadge(false);
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.createNotificationChannel(channel);
    }

    private Notification buildNotification(String text) {
        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(
                this, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL)
                .setContentTitle(getString(R.string.app_name))
                .setContentText(text)
                .setSmallIcon(R.drawable.ic_stat_download)
                .setContentIntent(tap)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .build();
    }

    /** Asks the system for a free port, so the engine can keep the same address across restarts. */
    private static int freePort() {
        try (ServerSocket socket = new ServerSocket(0)) {
            return socket.getLocalPort();
        } catch (IOException e) {
            return 0;   // the engine then picks one itself
        }
    }

    private String readAsset(String name) throws IOException {
        try (InputStream in = getAssets().open(name)) {
            return new String(readAll(in), StandardCharsets.UTF_8);
        }
    }

    private static String readFile(File file) throws IOException {
        try (InputStream in = new java.io.FileInputStream(file)) {
            return new String(readAll(in), StandardCharsets.UTF_8);
        }
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[16 * 1024];
        int read;
        while ((read = in.read(buffer)) > 0) out.write(buffer, 0, read);
        return out.toByteArray();
    }

    private static void deleteRecursively(File file) {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) deleteRecursively(child);
        //noinspection ResultOfMethodCallIgnored
        file.delete();
    }
}
