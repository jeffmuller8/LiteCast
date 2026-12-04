package com.litecast.app;

import android.content.res.Configuration;
import android.view.Window;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The phone's light/dark setting for the "System" theme (src/lib/theme-context.tsx). The
 * activity handles dark-mode changes itself (configChanges uiMode), so the web view isn't
 * recreated and can't be relied on to update prefers-color-scheme; this tells the page
 * directly. The page sends back the theme it shows, for the status and navigation bar icons.
 */
@CapacitorPlugin(name = "LiteCastTheme")
public class LiteCastThemePlugin extends Plugin {

    private static boolean isDark(Configuration config) {
        return (config.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    private static JSObject describe(boolean dark) {
        JSObject result = new JSObject();
        result.put("dark", dark);
        return result;
    }

    @PluginMethod
    public void getSystemTheme(PluginCall call) {
        call.resolve(describe(isDark(getContext().getResources().getConfiguration())));
    }

    @Override
    protected void handleOnConfigurationChanged(Configuration newConfig) {
        super.handleOnConfigurationChanged(newConfig);
        notifyListeners("systemTheme", describe(isDark(newConfig)));
    }

    // Dark icons on a light page, light icons on a dark one
    @PluginMethod
    public void setAppearance(PluginCall call) {
        boolean dark = Boolean.TRUE.equals(call.getBoolean("dark", true));
        getActivity().runOnUiThread(() -> {
            Window window = getActivity().getWindow();
            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
            controller.setAppearanceLightStatusBars(!dark);
            controller.setAppearanceLightNavigationBars(!dark);
            call.resolve();
        });
    }
}
