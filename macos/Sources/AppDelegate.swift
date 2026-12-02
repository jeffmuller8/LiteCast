import AppKit

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private var window: NSWindow!
    private var bridge: WebBridge!

    func applicationDidFinishLaunching(_ notification: Notification) {
        let siteString = Bundle.main.object(forInfoDictionaryKey: "LiteCastURL") as? String ?? "https://app.castlite.app"
        let site = URL(string: siteString)!

        bridge = WebBridge(site: site)

        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1200, height: 800),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "Cast Lite"
        window.minSize = NSSize(width: 420, height: 560)
        window.contentView = makeContentView()
        window.delegate = self
        window.center()
        window.setFrameAutosaveName("LiteCastMainWindow")
        window.makeKeyAndOrderFront(nil)

        NSApp.mainMenu = makeMainMenu()
        bridge.loadSite()
        NSApp.activate(ignoringOtherApps: true)
    }

    // The web view, with the splash photo over it until the first page has loaded
    private func makeContentView() -> NSView {
        let container = NSView()
        bridge.webView.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(bridge.webView)

        let splash = NSImageView()
        splash.wantsLayer = true
        splash.layer?.backgroundColor = NSColor(red: 0x02 / 255, green: 0x33 / 255, blue: 0x5E / 255, alpha: 1).cgColor
        splash.imageScaling = .scaleProportionallyUpOrDown
        if let url = Bundle.main.url(forResource: "Splash", withExtension: "webp") {
            splash.image = NSImage(contentsOf: url)
        }
        splash.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(splash)

        for view in [bridge.webView, splash] as [NSView] {
            NSLayoutConstraint.activate([
                view.leadingAnchor.constraint(equalTo: container.leadingAnchor),
                view.trailingAnchor.constraint(equalTo: container.trailingAnchor),
                view.topAnchor.constraint(equalTo: container.topAnchor),
                view.bottomAnchor.constraint(equalTo: container.bottomAnchor),
            ])
        }

        // At least 1.2s so it doesn't just flash, at most 8s if the site is slow
        let shownAt = Date()
        var hidden = false
        let hide = {
            guard !hidden else { return }
            hidden = true
            NSAnimationContext.runAnimationGroup({ context in
                context.duration = 0.3
                splash.animator().alphaValue = 0
            }, completionHandler: { splash.removeFromSuperview() })
        }
        bridge.onPageLoaded = { [weak self] in
            self?.bridge.onPageLoaded = nil
            let wait = max(0, 1.2 - Date().timeIntervalSince(shownAt))
            DispatchQueue.main.asyncAfter(deadline: .now() + wait, execute: hide)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 8, execute: hide)
        return container
    }

    // Closing the window hides it so an episode keeps playing; the Dock icon brings it back
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        sender.orderOut(nil)
        return false
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showWindow()
        return true
    }

    // litecast://auth?state=…&idToken=… from the browser sign-in page
    func application(_ application: NSApplication, open urls: [URL]) {
        for url in urls where url.scheme == "litecast" {
            if bridge.auth.handleCallback(url) { showWindow() }
        }
    }

    private func showWindow() {
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    @objc private func reloadPage(_ sender: Any?) {
        bridge.webView.reload()
    }

    @objc private func showMainWindow(_ sender: Any?) {
        showWindow()
    }

    private func makeMainMenu() -> NSMenu {
        let main = NSMenu()

        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About Cast Lite", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide Cast Lite", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit Cast Lite", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        main.addItem(submenu: appMenu, title: "Cast Lite")

        // Without these the standard shortcuts (copy, paste, select all) don't reach the page
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        main.addItem(submenu: editMenu, title: "Edit")

        let viewMenu = NSMenu(title: "View")
        let reload = viewMenu.addItem(withTitle: "Reload", action: #selector(reloadPage(_:)), keyEquivalent: "r")
        reload.target = self
        main.addItem(submenu: viewMenu, title: "View")

        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowMenu.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        windowMenu.addItem(.separator())
        let show = windowMenu.addItem(withTitle: "Cast Lite", action: #selector(showMainWindow(_:)), keyEquivalent: "0")
        show.target = self
        main.addItem(submenu: windowMenu, title: "Window")
        NSApp.windowsMenu = windowMenu

        return main
    }
}

private extension NSMenu {
    func addItem(submenu: NSMenu, title: String) {
        let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        item.submenu = submenu
        addItem(item)
    }
}
