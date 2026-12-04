using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Security.Cryptography;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace CastLite
{
    /// <summary>
    /// The Cast Lite window: the web player (app.castlite.app) in Edge WebView2. The page talks
    /// to the app through window.LiteCastMac (the bridge script below, the same shape as the Mac
    /// app's), which src/lib/native-bridge.ts wraps. Windows only provides sign-in: Google blocks
    /// its sign-in page in embedded browsers, so it happens in the default browser. Audio plays
    /// in the page itself; WebView2 keeps it going while minimized, and Windows' media keys and
    /// media flyout control it through the page's Media Session.
    /// </summary>
    internal sealed class MainForm : Form
    {
        private static readonly Color Navy = Color.FromArgb(0x02, 0x33, 0x5E);
        private static readonly TimeSpan SplashMin = TimeSpan.FromMilliseconds(1200);
        private static readonly TimeSpan SplashMax = TimeSpan.FromSeconds(8);

        private static readonly string BridgeScript = @"
(() => {
  if (window.LiteCastMac || !window.chrome || !window.chrome.webview) return;
  const listeners = new Map();
  const pending = new Map();
  let nextId = 1;
  window.chrome.webview.addEventListener('message', (e) => {
    const m = e.data || {};
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      m.error != null ? p.reject(new Error(m.error)) : p.resolve(m.result);
    } else if (m.event) {
      const set = listeners.get(m.plugin + ':' + m.event);
      if (set) set.forEach((fn) => { try { fn(m.data); } catch (err) { console.error(err); } });
    }
  });
  window.LiteCastMac = {
    platform: 'windows',
    plugins: ['LiteCastAuth'],
    call(plugin, method, args) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        window.chrome.webview.postMessage({ id, plugin, method, args: args || {} });
      });
    },
    addListener(plugin, event, fn) {
      const key = plugin + ':' + event;
      if (!listeners.has(key)) listeners.set(key, new Set());
      listeners.get(key).add(fn);
      return { remove: () => listeners.get(key).delete(fn) };
    },
  };
})();";

        private readonly Uri site;
        private readonly WebView2 web;
        private readonly PictureBox splash;
        private readonly DateTime shownAt = DateTime.UtcNow;
        private readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
        private bool ready;
        private string urlToOpen;

        // The sign-in waiting for the browser: its state nonce and the page call to answer
        private string pendingState;
        private long pendingCallId;

        public MainForm()
        {
            string custom = Environment.GetEnvironmentVariable("LITECAST_URL");
            site = new Uri(string.IsNullOrEmpty(custom) ? "https://app.castlite.app/" : custom);

            Text = "Cast Lite";
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            BackColor = Navy;
            StartPosition = FormStartPosition.CenterScreen;
            Size = new Size(1240, 820);
            MinimumSize = new Size(380, 520);

            web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Navy };
            splash = new PictureBox
            {
                Dock = DockStyle.Fill,
                BackColor = Navy,
                SizeMode = PictureBoxSizeMode.Zoom,
                Image = LoadSplash(),
            };
            Controls.Add(web);
            Controls.Add(splash);
            splash.BringToFront();

            var maxSplash = new Timer { Interval = (int)SplashMax.TotalMilliseconds };
            maxSplash.Tick += (s, e) =>
            {
                maxSplash.Stop();
                HideSplash();
            };
            maxSplash.Start();

            Load += async (s, e) => await StartAsync();
        }

        private static Image LoadSplash()
        {
            using (Stream stream = typeof(MainForm).Assembly.GetManifestResourceStream("Splash.jpg"))
            {
                return stream != null ? Image.FromStream(stream) : null;
            }
        }

        private async System.Threading.Tasks.Task StartAsync()
        {
            string dataFolder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Cast Lite",
                "WebView2"
            );
            try
            {
                // The loader is in runtimes\<processor>\native next to the app
                string arch;
                switch (System.Runtime.InteropServices.RuntimeInformation.ProcessArchitecture)
                {
                    case System.Runtime.InteropServices.Architecture.Arm64: arch = "win-arm64"; break;
                    case System.Runtime.InteropServices.Architecture.X86: arch = "win-x86"; break;
                    default: arch = "win-x64"; break;
                }
                string loaderFolder = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "runtimes", arch, "native");
                if (File.Exists(Path.Combine(loaderFolder, "WebView2Loader.dll")))
                {
                    CoreWebView2Environment.SetLoaderDllFolderPath(loaderFolder);
                }

                // Lets Windows' media keys and media flyout control the page's audio
                var options = new CoreWebView2EnvironmentOptions("--enable-features=HardwareMediaKeyHandling");
                var environment = await CoreWebView2Environment.CreateAsync(null, dataFolder, options);
                await web.EnsureCoreWebView2Async(environment);
            }
            catch (WebView2RuntimeNotFoundException)
            {
                HideSplash();
                if (MessageBox.Show(
                        this,
                        "Cast Lite needs Microsoft Edge WebView2, which is missing on this PC. Download it now?",
                        "Cast Lite",
                        MessageBoxButtons.YesNo,
                        MessageBoxIcon.Information) == DialogResult.Yes)
                {
                    OpenExternal("https://go.microsoft.com/fwlink/p/?LinkId=2124703");
                }
                Close();
                return;
            }

            CoreWebView2 core = web.CoreWebView2;
            core.Settings.UserAgent += " CastLiteWindows/0.1";
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = true;
            await core.AddScriptToExecuteOnDocumentCreatedAsync(BridgeScript);
            core.WebMessageReceived += OnWebMessage;
            core.NavigationStarting += OnNavigationStarting;
            core.NewWindowRequested += OnNewWindowRequested;
            core.NavigationCompleted += OnNavigationCompleted;
            core.DocumentTitleChanged += (s, e) => Text = "Cast Lite";
            core.Navigate(site.AbsoluteUri);

            ready = true;
            if (urlToOpen != null)
            {
                string url = urlToOpen;
                urlToOpen = null;
                OpenUrlFromOtherCopy(url);
            }
        }

        // MARK: Splash

        private void HideSplash()
        {
            if (!splash.Visible) return;
            TimeSpan left = SplashMin - (DateTime.UtcNow - shownAt);
            if (left > TimeSpan.Zero)
            {
                var wait = new Timer { Interval = Math.Max(1, (int)left.TotalMilliseconds) };
                wait.Tick += (s, e) =>
                {
                    wait.Stop();
                    splash.Visible = false;
                };
                wait.Start();
            }
            else
            {
                splash.Visible = false;
            }
        }

        // MARK: Navigation

        private bool IsAppPage(Uri url) =>
            url != null && url.Scheme == site.Scheme && url.Host == site.Host && url.Port == site.Port;

        private static void OpenExternal(string url)
        {
            try
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            }
            catch (Exception)
            {
                // No browser registered
            }
        }

        // The app's pages stay in the window; other links open in the default browser
        private void OnNavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs e)
        {
            if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out Uri url)) return;
            if (IsAppPage(url) || url.Scheme == "about" || url.Scheme == "data" || url.Scheme == "blob") return;
            e.Cancel = true;
            if (url.Scheme == "http" || url.Scheme == "https" || url.Scheme == "mailto") OpenExternal(url.AbsoluteUri);
        }

        // target="_blank" links and window.open
        private void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            e.Handled = true;
            if (Uri.TryCreate(e.Uri, UriKind.Absolute, out Uri url))
            {
                if (IsAppPage(url)) web.CoreWebView2.Navigate(url.AbsoluteUri);
                else if (url.Scheme == "http" || url.Scheme == "https" || url.Scheme == "mailto") OpenExternal(url.AbsoluteUri);
            }
        }

        private void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            HideSplash();
            if (e.IsSuccess || e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled) return;
            // Offline or the site is down: a short message with a retry
            web.CoreWebView2.NavigateToString(
                "<html><body style=\"margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;" +
                "justify-content:center;background:#09090b;color:#fafafa;font-family:'Segoe UI',sans-serif;text-align:center\">" +
                "<p>Cast Lite couldn't reach the internet.</p>" +
                "<p><a href=\"" + site.AbsoluteUri + "\" style=\"color:#38bdf8\">Try again</a></p></body></html>"
            );
        }

        // MARK: Page → app

        private void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            // Only the app's own pages get the bridge
            if (!Uri.TryCreate(e.Source, UriKind.Absolute, out Uri source) || !IsAppPage(source)) return;

            Dictionary<string, object> message;
            try
            {
                message = json.Deserialize<Dictionary<string, object>>(e.WebMessageAsJson);
            }
            catch (Exception)
            {
                return;
            }
            if (message == null || !message.TryGetValue("id", out object idValue)) return;
            long id = Convert.ToInt64(idValue);
            string plugin = message.TryGetValue("plugin", out object p) ? p as string : null;
            string method = message.TryGetValue("method", out object m) ? m as string : null;

            if (plugin != "LiteCastAuth")
            {
                Reply(id, null, "Unknown plugin " + plugin);
                return;
            }
            switch (method)
            {
                case "signInWithGoogle":
                    StartSignIn(id);
                    break;
                case "signOut":
                    Reply(id, null, null);
                    break;
                default:
                    Reply(id, null, "Unknown method " + method);
                    break;
            }
        }

        private void Reply(long id, object result, string error)
        {
            if (web.CoreWebView2 == null) return;
            web.CoreWebView2.PostWebMessageAsJson(json.Serialize(new Dictionary<string, object>
            {
                ["id"] = id,
                ["result"] = result,
                ["error"] = error,
            }));
        }

        // MARK: Sign-in through the browser

        private void StartSignIn(long callId)
        {
            // A newer attempt replaces one abandoned in the browser
            if (pendingState != null) Reply(pendingCallId, null, "CANCELLED");

            // Random state ties the callback to this attempt, so another page can't sign the app
            // in to a different account by opening a litecast:// link
            var bytes = new byte[24];
            using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(bytes);
            string state = Convert.ToBase64String(bytes).Replace('+', '-').Replace('/', '_').TrimEnd('=');

            pendingState = state;
            pendingCallId = callId;
            OpenExternal(new Uri(site, "desktop-sign-in").AbsoluteUri + "?state=" + Uri.EscapeDataString(state));
        }

        /// <summary>A litecast:// link from the command line, once the page is set up.</summary>
        public void OpenUrlWhenReady(string url)
        {
            if (ready) OpenUrlFromOtherCopy(url);
            else urlToOpen = url;
        }

        /// <summary>A second copy was started (with a litecast:// link, or none): come to the front.</summary>
        public void OpenUrlFromOtherCopy(string url)
        {
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Activate();
            if (!ready)
            {
                if (!string.IsNullOrEmpty(url)) urlToOpen = url;
                return;
            }
            if (string.IsNullOrEmpty(url) || !Uri.TryCreate(url, UriKind.Absolute, out Uri link)) return;
            if (link.Scheme != "litecast" || link.Host != "auth") return;

            var query = ParseQuery(link.Query);
            if (pendingState == null || !query.TryGetValue("state", out string state) || state != pendingState) return;
            long callId = pendingCallId;
            pendingState = null;
            if (query.TryGetValue("idToken", out string idToken) && !string.IsNullOrEmpty(idToken))
            {
                Reply(callId, new Dictionary<string, object> { ["idToken"] = idToken }, null);
            }
            else
            {
                Reply(callId, null, query.TryGetValue("error", out string error) ? error : "Sign-in failed");
            }
        }

        private static Dictionary<string, string> ParseQuery(string query)
        {
            var result = new Dictionary<string, string>();
            foreach (string pair in query.TrimStart('?').Split('&'))
            {
                if (pair.Length == 0) continue;
                int eq = pair.IndexOf('=');
                string key = Uri.UnescapeDataString((eq < 0 ? pair : pair.Substring(0, eq)).Replace('+', ' '));
                string value = eq < 0 ? "" : Uri.UnescapeDataString(pair.Substring(eq + 1).Replace('+', ' '));
                result[key] = value;
            }
            return result;
        }
    }
}
