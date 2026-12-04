package com.litecast.app;

import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.ImageView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {

    // The photo splash stays up at least this long, and at most this long if the site is slow
    private static final long SPLASH_MIN_MS = 1200;
    private static final long SPLASH_MAX_MS = 8000;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(LiteCastAudioPlugin.class);
        registerPlugin(LiteCastAuthPlugin.class);
        registerPlugin(LiteCastThemePlugin.class);
        super.onCreate(savedInstanceState);

        WebView webView = getBridge().getWebView();
        // Not when Android recreates the activity (rotation, coming back after being reclaimed)
        if (savedInstanceState == null) showSplash();
        // Keep the web page's process at full priority while the app is in the background, so
        // the player's progress saves and queue keep running alongside native playback
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        }

        // Back goes back within the app; at the first page it backgrounds the app instead of
        // closing it, so the page and its player stay alive
        getOnBackPressedDispatcher().addCallback(
            this,
            new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    if (webView.canGoBack()) {
                        webView.goBack();
                    } else {
                        moveTaskToBack(true);
                    }
                }
            }
        );
    }

    // The photo splash, over the page until it has loaded. Android 12+ only allows an icon on
    // the system splash, so this follows it.
    private void showSplash() {
        ViewGroup root = findViewById(android.R.id.content);
        ImageView splash = new ImageView(this);
        splash.setImageResource(R.drawable.splash_photo);
        splash.setScaleType(ImageView.ScaleType.CENTER_CROP);
        splash.setBackgroundColor(0xFF02335E);
        root.addView(splash, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        long shownAt = SystemClock.uptimeMillis();
        boolean[] hidden = { false };
        Runnable hide = () -> {
            if (hidden[0]) return;
            hidden[0] = true;
            splash.animate().alpha(0f).setDuration(300).withEndAction(() -> root.removeView(splash));
        };
        getBridge().addWebViewListener(new WebViewListener() {
            @Override
            public void onPageLoaded(WebView view) {
                long wait = Math.max(0, SPLASH_MIN_MS - (SystemClock.uptimeMillis() - shownAt));
                splash.postDelayed(hide, wait);
            }
        });
        splash.postDelayed(hide, SPLASH_MAX_MS);
    }
}
