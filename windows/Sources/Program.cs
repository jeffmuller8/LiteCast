using System;
using System.IO;
using System.IO.Pipes;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace CastLite
{
    /// <summary>
    /// Starts Cast Lite, or hands a litecast:// link to the copy already running. Sign-in
    /// finishes in the browser, which opens litecast://auth?…; Windows starts a second copy of
    /// the app with that link, and this passes it to the first over a named pipe.
    /// </summary>
    internal static class Program
    {
        private const string MutexName = @"Local\CastLite.SingleInstance";
        private const string PipeName = "CastLite.OpenUrl";

        [STAThread]
        private static void Main(string[] args)
        {
            string url = args.Length > 0 ? args[0] : null;
            using (var mutex = new Mutex(true, MutexName, out bool first))
            {
                if (!first)
                {
                    SendToRunningCopy(url);
                    return;
                }

                RegisterUrlScheme();
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                var form = new MainForm();
                StartPipeServer(form);
                if (url != null) form.OpenUrlWhenReady(url);
                Application.Run(form);
            }
        }

        // Also done by the installer; repeating it keeps a moved or copied app working
        private static void RegisterUrlScheme()
        {
            try
            {
                using (var key = Registry.CurrentUser.CreateSubKey(@"Software\Classes\litecast"))
                {
                    key.SetValue("", "URL:Cast Lite");
                    key.SetValue("URL Protocol", "");
                    using (var command = key.CreateSubKey(@"shell\open\command"))
                    {
                        command.SetValue("", "\"" + Application.ExecutablePath + "\" \"%1\"");
                    }
                }
            }
            catch (Exception)
            {
                // Sign-in from the browser won't come back to the app, but everything else works
            }
        }

        private static void SendToRunningCopy(string url)
        {
            try
            {
                using (var pipe = new NamedPipeClientStream(".", PipeName, PipeDirection.Out))
                {
                    pipe.Connect(3000);
                    using (var writer = new StreamWriter(pipe))
                    {
                        writer.WriteLine(url ?? "");
                    }
                }
            }
            catch (Exception)
            {
                // The first copy is closing; nothing to hand over to
            }
        }

        private static void StartPipeServer(MainForm form)
        {
            var thread = new Thread(() =>
            {
                while (true)
                {
                    try
                    {
                        using (var pipe = new NamedPipeServerStream(PipeName, PipeDirection.In))
                        {
                            pipe.WaitForConnection();
                            using (var reader = new StreamReader(pipe))
                            {
                                string line = reader.ReadLine() ?? "";
                                form.BeginInvoke(new Action(() => form.OpenUrlFromOtherCopy(line)));
                            }
                        }
                    }
                    catch (Exception)
                    {
                        Thread.Sleep(500);
                    }
                }
            })
            { IsBackground = true, Name = "litecast:// listener" };
            thread.Start();
        }
    }
}
