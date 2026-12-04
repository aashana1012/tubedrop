package com.tubedrop.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The app's only screen: a web view showing the TubeDrop dashboard.
 *
 * The dashboard is served by the engine running inside this app (see EngineService), so the
 * page talks to this phone only. This class waits for the engine, loads the page, and gives
 * the page a few phone abilities it cannot have by itself: opening a finished file in
 * another app, reading the clipboard, and receiving links shared from other apps.
 */
public class MainActivity extends Activity {

    private static final int REQUEST_FILE = 7;
    private static final int REQUEST_PERMISSIONS = 8;
    private static final Pattern LINK = Pattern.compile("https?://\\S+");

    private final Handler handler = new Handler(Looper.getMainLooper());
    private WebView web;
    private TextView message;
    private ScrollView messageHolder;
    private ValueCallback<Uri[]> fileCallback;
    private String pendingShare;
    private int loadedPort;
    private boolean engineRequested;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        buildLayout();
        configureWebView();
        pendingShare = sharedLink(getIntent());

        // Android 10 and older must grant storage access before the engine picks its folder.
        boolean needsStorage = Build.VERSION.SDK_INT <= Build.VERSION_CODES.Q
                && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED;
        boolean needsNotify = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED;
        if (needsStorage) {
            requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQUEST_PERMISSIONS);
        } else {
            if (needsNotify) requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQUEST_PERMISSIONS);
            startEngine();
        }
        handler.post(this::followEngine);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        // Granted or not, carry on. Without storage access the engine uses the app's own folder.
        if (requestCode == REQUEST_PERMISSIONS) startEngine();
    }

    private void startEngine() {
        if (engineRequested) return;
        engineRequested = true;
        startForegroundService(new Intent(this, EngineService.class));
    }

    /** Twice a second: show progress while the engine starts, then load or reload the page. */
    private void followEngine() {
        String state = EngineService.state;
        int port = EngineService.port;
        if (EngineService.STATE_READY.equals(state) && port > 0) {
            if (port != loadedPort) loadDashboard(port);
        } else if (EngineService.STATE_FAILED.equals(state)) {
            showMessage(EngineService.failure, true);
        } else if (loadedPort == 0) {
            showMessage(EngineService.status, false);
        }
        handler.postDelayed(this::followEngine, 500);
    }

    private void loadDashboard(int port) {
        String url = "http://127.0.0.1:" + port + "/?t=" + EngineService.token;
        if (pendingShare != null) {
            url += "&url=" + Uri.encode(pendingShare);
            pendingShare = null;
        }
        loadedPort = port;
        web.loadUrl(url);
        web.setVisibility(View.VISIBLE);
        messageHolder.setVisibility(View.GONE);
    }

    private void showMessage(String text, boolean isError) {
        message.setText(text);
        message.setGravity(isError ? Gravity.START : Gravity.CENTER);
        message.setTextSize(TypedValue.COMPLEX_UNIT_SP, isError ? 12 : 16);
        message.setTextIsSelectable(isError);
        messageHolder.setVisibility(View.VISIBLE);
        web.setVisibility(View.INVISIBLE);
        if (isError) loadedPort = 0;
    }

    // ------------------------------------------------------------------ links shared from other apps

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String link = sharedLink(intent);
        if (link == null) return;
        if (loadedPort > 0) {
            web.evaluateJavascript("window.tubedropShare && window.tubedropShare(" + JSONObject.quote(link) + ")", null);
        } else {
            pendingShare = link;
        }
    }

    /** Pulls the first web link out of text shared to the app, or null if there is none. */
    private static String sharedLink(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return null;
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        if (text == null) return null;
        Matcher match = LINK.matcher(text);
        return match.find() ? match.group() : null;
    }

    // ------------------------------------------------------------------ screen and web view

    private void buildLayout() {
        int background = Color.parseColor("#0A0B10");
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(background);

        web = new WebView(this);
        web.setBackgroundColor(background);
        web.setVisibility(View.INVISIBLE);
        root.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        message = new TextView(this);
        message.setTextColor(Color.parseColor("#A6ADBB"));
        int pad = (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, 28, getResources().getDisplayMetrics());
        message.setPadding(pad, pad, pad, pad);
        message.setText("Starting…");
        messageHolder = new ScrollView(this);
        messageHolder.setFillViewport(true);
        messageHolder.addView(message, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        message.setGravity(Gravity.CENTER);
        root.addView(messageHolder, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        setContentView(root);
    }

    @SuppressLint({"SetJavaScriptEnabled", "JavascriptInterface"})
    private void configureWebView() {
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setSupportZoom(false);
        settings.setTextZoom(100);

        web.addJavascriptInterface(new Bridge(), "TubeDropAndroid");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri target = request.getUrl();
                if ("127.0.0.1".equals(target.getHost())) return false;
                // Anything that is not the dashboard itself opens in the phone's browser.
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, target));
                } catch (ActivityNotFoundException ignored) {
                    // No browser installed. Nothing sensible to do.
                }
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                Intent pick = new Intent(Intent.ACTION_GET_CONTENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("*/*");
                try {
                    startActivityForResult(Intent.createChooser(pick, "Choose your cookies file"), REQUEST_FILE);
                } catch (ActivityNotFoundException e) {
                    fileCallback = null;
                    callback.onReceiveValue(null);
                }
                return true;
            }
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQUEST_FILE || fileCallback == null) return;
        Uri picked = resultCode == RESULT_OK && data != null ? data.getData() : null;
        fileCallback.onReceiveValue(picked != null ? new Uri[]{picked} : null);
        fileCallback = null;
    }

    /** Back sends the app to the background instead of closing it, so downloads keep going. */
    @Override
    public void onBackPressed() {
        moveTaskToBack(true);
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        web.destroy();
        super.onDestroy();
    }

    // ------------------------------------------------------------------ abilities offered to the page

    /** Methods the dashboard's JavaScript can call as window.TubeDropAndroid. */
    private final class Bridge {

        /** Opens a finished download in another app, such as a music or video player. */
        @JavascriptInterface
        public void openFile(String path) {
            runOnUiThread(() -> open(path));
        }

        /** Opens the phone's Downloads app, where the TubeDrop folder lives. */
        @JavascriptInterface
        public void openDownloads() {
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS));
                } catch (ActivityNotFoundException e) {
                    Toast.makeText(MainActivity.this, "Your files are in Download/TubeDrop.", Toast.LENGTH_LONG).show();
                }
            });
        }

        /** Puts text on the clipboard, for the dashboard's Copy buttons. */
        @JavascriptInterface
        public void writeClipboard(String text) {
            runOnUiThread(() -> {
                ClipboardManager clipboard = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (clipboard != null) clipboard.setPrimaryClip(ClipData.newPlainText("TubeDrop", text));
            });
        }

        /** Returns the text on the clipboard, or an empty string. */
        @JavascriptInterface
        public String readClipboard() {
            ClipboardManager clipboard = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            ClipData clip = clipboard != null ? clipboard.getPrimaryClip() : null;
            if (clip == null || clip.getItemCount() == 0) return "";
            CharSequence text = clip.getItemAt(0).coerceToText(MainActivity.this);
            return text != null ? text.toString() : "";
        }
    }

    private void open(String path) {
        try {
            File file = new File(path).getCanonicalFile();
            if (!file.isFile() || !isDownload(file)) {
                Toast.makeText(this, "That file is no longer there.", Toast.LENGTH_SHORT).show();
                return;
            }
            String name = file.getName();
            int dot = name.lastIndexOf('.');
            String extension = dot >= 0 ? name.substring(dot + 1).toLowerCase(Locale.ROOT) : "";
            String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension);
            Uri uri = FileProvider.getUriForFile(this, "com.tubedrop.app.files", file);
            Intent view = new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, type != null ? type : "*/*")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(Intent.createChooser(view, "Open with"));
        } catch (IOException | IllegalArgumentException | ActivityNotFoundException e) {
            Toast.makeText(this, "No app on this phone can open that file.", Toast.LENGTH_LONG).show();
        }
    }

    /** Only files inside TubeDrop's own download folders may be handed to other apps. */
    private static boolean isDownload(File file) throws IOException {
        String path = file.getPath() + File.separator;
        for (String folder : new String[]{EngineService.sharedDir, EngineService.privateDir}) {
            if (folder.isEmpty()) continue;
            if (path.startsWith(new File(folder).getCanonicalPath() + File.separator)) return true;
        }
        return false;
    }
}
