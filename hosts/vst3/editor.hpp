#pragma once
// Control-thread HWND hosting and LAN-oriented JPEG capture. Only this editor's
// child windows receive input; no desktop capture or global input injection.
#include "pluginterfaces/gui/iplugview.h"
#include "pluginterfaces/base/keycodes.h"
#include <gdiplus.h>
#include <commctrl.h>
#include <chrono>

namespace sqrctl::vst3 {
void check(bool, const char*);
inline std::string base64(const unsigned char* bytes, size_t size) {
    constexpr char alphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string result; result.reserve((size + 2) / 3 * 4);
    for (size_t i = 0; i < size; i += 3) {
        const auto n = (uint32_t(bytes[i]) << 16) | (i + 1 < size ? uint32_t(bytes[i + 1]) << 8 : 0) |
                       (i + 2 < size ? bytes[i + 2] : 0);
        result += alphabet[n >> 18]; result += alphabet[(n >> 12) & 63];
        result += i + 1 < size ? alphabet[(n >> 6) & 63] : '=';
        result += i + 2 < size ? alphabet[n & 63] : '=';
    }
    return result;
}
class Editor final : public IPlugFrame {
    Ptr<IPlugView> view;
    HWND window{}, pressed{}, hovered{};
    POINT pointer{}, hover_origin{};
    WPARAM pointer_flags{};
    bool remote_tracking{}, hover_sent{};
    std::chrono::steady_clock::time_point hover_started{};
    UINT hover_time{400}, hover_width{4}, hover_height{4};
    ULONG_PTR imaging{};
    bool attached{};
    int width{}, height{};
    unsigned buttons{};
    struct Key { char16 character; int16 code, modifiers; };
    std::map<uint32_t, Key> keys;
    std::chrono::steady_clock::time_point captured{};
    static bool valid(const ViewRect& size) {
        return size.left == 0 && size.top == 0 && size.right > 0 && size.bottom > 0 &&
               size.right <= 4096 && size.bottom <= 2160 && int64_t(size.right) * size.bottom <= 8 * 1024 * 1024;
    }
    bool owns(HWND target) const { return target && (target == window || IsChild(window, target)); }
    static LRESULT CALLBACK trackingProc(HWND hwnd, UINT msg, WPARAM w, LPARAM l, UINT_PTR id, DWORD_PTR data) {
        auto& self = *reinterpret_cast<Editor*>(data);
        // TrackMouseEvent observes the host's physical cursor, which is never
        // over this off-desktop editor. Only the browser may end its hover.
        if ((msg == WM_MOUSELEAVE || msg == WM_MOUSEHOVER) && !self.remote_tracking) return 0;
        if (msg == WM_NCDESTROY) {
            if (self.hovered == hwnd) self.hovered = nullptr;
            RemoveWindowSubclass(hwnd, trackingProc, id);
        }
        return DefSubclassProc(hwnd, msg, w, l);
    }
    void track(HWND child) {
        check(SetWindowSubclass(child, trackingProc, reinterpret_cast<UINT_PTR>(this), reinterpret_cast<DWORD_PTR>(this)) != FALSE,
              "Cannot track plugin editor pointer");
    }
    void leave() {
        const auto previous = hovered; hovered = nullptr; hover_sent = false;
        if (owns(previous)) {
            TRACKMOUSEEVENT cancel{sizeof(cancel), TME_CANCEL | TME_HOVER | TME_LEAVE, previous, 0};
            TrackMouseEvent(&cancel);
            remote_tracking = true; SendMessageW(previous, WM_MOUSELEAVE, 0, 0); remote_tracking = false;
        }
    }
    void move(HWND child, POINT point, WPARAM flags) {
        const bool changed = hovered != child;
        const bool moved = pointer.x != point.x || pointer.y != point.y;
        if (changed) { leave(); track(child); hovered = child; }
        pointer = point; pointer_flags = flags;
        if (changed || (hover_sent && moved) || std::abs(point.x - hover_origin.x) > LONG(hover_width / 2) ||
                       std::abs(point.y - hover_origin.y) > LONG(hover_height / 2)) {
            hover_origin = point; hover_started = std::chrono::steady_clock::now(); hover_sent = false;
        }
    }
    HWND target(POINT point) const {
        HWND current = window;
        for (int i = 0; i < 32; ++i) {
            POINT local = point; MapWindowPoints(window, current, &local, 1);
            auto child = ChildWindowFromPointEx(current, local, CWP_SKIPINVISIBLE | CWP_SKIPDISABLED | CWP_SKIPTRANSPARENT);
            if (!child || child == current) break;
            current = child;
        }
        return current;
    }
    static LRESULT CALLBACK windowProc(HWND hwnd, UINT msg, WPARAM w, LPARAM l) {
        if (msg == WM_CLOSE) return 0;
        if (msg == WM_MOUSEACTIVATE) return MA_NOACTIVATE;
        return DefWindowProcW(hwnd, msg, w, l);
    }
  public:
    SQR_VST_EMBEDDED(IPlugFrame)
    void open(IEditController* controller) {
        check(controller && (view.p = controller->createView(ViewType::kEditor)), "This plugin has no custom editor");
        check(view->isPlatformTypeSupported(kPlatformTypeHWND) == kResultTrue, "Plugin editor does not support Windows HWND");
        ViewRect size; check(view->getSize(&size) == kResultOk && valid(size), "Unsupported plugin editor size (maximum 4096 × 2160)");
        Gdiplus::GdiplusStartupInput startup;
        check(Gdiplus::GdiplusStartup(&imaging, &startup, nullptr) == Gdiplus::Ok, "Cannot initialize editor image encoder");
        WNDCLASSW cls{}; cls.lpfnWndProc = windowProc; cls.hInstance = GetModuleHandleW(nullptr);
        cls.lpszClassName = L"SQRCTL VST3 stream"; cls.hCursor = LoadCursorW(nullptr, MAKEINTRESOURCEW(32512));
        RegisterClassW(&cls);
        width = size.right; height = size.bottom;
        // Keep a real, non-minimized window for plugin timers/rendering, outside
        // the desktop work area. Never take foreground focus from the operator.
        window = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, cls.lpszClassName, L"SQRCTL VST3 editor",
            WS_POPUP | WS_CLIPCHILDREN, GetSystemMetrics(SM_XVIRTUALSCREEN) - 4200,
            GetSystemMetrics(SM_YVIRTUALSCREEN), width, height, nullptr, nullptr, cls.hInstance, nullptr);
        check(window != nullptr, "Cannot create plugin editor window");
        view->setFrame(this);
        check(view->attached(window, kPlatformTypeHWND) == kResultOk, "Cannot attach plugin editor");
        attached = true;
        SystemParametersInfoW(SPI_GETMOUSEHOVERTIME, 0, &hover_time, 0);
        SystemParametersInfoW(SPI_GETMOUSEHOVERWIDTH, 0, &hover_width, 0);
        SystemParametersInfoW(SPI_GETMOUSEHOVERHEIGHT, 0, &hover_height, 0);
        view->getSize(&size); check(valid(size), "Unsupported plugin editor size");
        resizeView(view.p, &size);
        ShowWindow(window, SW_SHOWNOACTIVATE); UpdateWindow(window);
    }
    ~Editor() {
        release_input();
        if (window) {
            EnumChildWindows(window, [](HWND child, LPARAM data) -> BOOL {
                RemoveWindowSubclass(child, trackingProc, UINT_PTR(data)); return TRUE;
            }, reinterpret_cast<LPARAM>(this));
            RemoveWindowSubclass(window, trackingProc, reinterpret_cast<UINT_PTR>(this));
        }
        if (view) { if (attached) view->removed(); view->setFrame(nullptr); view.reset(); }
        if (window) DestroyWindow(window);
        if (imaging) Gdiplus::GdiplusShutdown(imaging);
    }
    tresult PLUGIN_API resizeView(IPlugView* source, ViewRect* size) override {
        if (source != view.p || !size || !valid(*size) || !window) return kInvalidArgument;
        width = size->right; height = size->bottom;
        SetWindowPos(window, nullptr, 0, 0, width, height, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
        return view->onSize(size);
    }
    Json dimensions() const { return {{"width", width}, {"height", height}}; }
    void service() {
        if (!owns(hovered) || hover_sent || buttons ||
            std::chrono::steady_clock::now() - hover_started < std::chrono::milliseconds(hover_time)) return;
        hover_sent = true;
        POINT local = pointer; MapWindowPoints(window, hovered, &local, 1);
        remote_tracking = true;
        SendMessageW(hovered, WM_MOUSEHOVER, pointer_flags, MAKELPARAM(short(local.x), short(local.y)));
        remote_tracking = false;
    }
    Json frame() {
        check(IsWindow(window), "Plugin editor window was closed");
        const auto now = std::chrono::steady_clock::now();
        auto result = dimensions();
        if (now - captured < std::chrono::milliseconds(30)) { result["image"] = nullptr; return result; }
        captured = now;
        struct Capture {
            HDC dc{CreateCompatibleDC(nullptr)}; HBITMAP bitmap{}; HGDIOBJ old{};
            ~Capture() { if (old) SelectObject(dc, old); if (bitmap) DeleteObject(bitmap); if (dc) DeleteDC(dc); }
        } capture;
        BITMAPINFO info{}; info.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
        info.bmiHeader.biWidth = width; info.bmiHeader.biHeight = -height;
        info.bmiHeader.biPlanes = 1; info.bmiHeader.biBitCount = 32; info.bmiHeader.biCompression = BI_RGB;
        void* pixels{};
        check(capture.dc && (capture.bitmap = CreateDIBSection(capture.dc, &info, DIB_RGB_COLORS, &pixels, nullptr, 0)), "Cannot allocate editor image");
        capture.old = SelectObject(capture.dc, capture.bitmap);
        std::memset(pixels, 0, size_t(width) * size_t(height) * 4);
        // PW_RENDERFULLCONTENT (2) includes supported compositor-backed content.
        const auto printed = PrintWindow(window, capture.dc, PW_CLIENTONLY | 2);
        GdiFlush();
        const auto* rgb = static_cast<const uint32_t*>(pixels);
        const bool blank = std::all_of(rgb, rgb + size_t(width) * height, [](uint32_t pixel) { return (pixel & 0xffffff) == 0; });
        // Off-desktop GDI children may be omitted by the compositor path. Ask
        // the window tree to paint directly into the same DC in that case.
        if (!printed || blank) {
            SendMessageW(window, WM_PRINT, reinterpret_cast<WPARAM>(capture.dc), PRF_CLIENT | PRF_CHILDREN | PRF_ERASEBKGND);
            GdiFlush();
        }
        Gdiplus::Bitmap bitmap(width, height, width * 4, PixelFormat32bppRGB, static_cast<BYTE*>(pixels));
        struct StreamHolder { IStream* p{}; ~StreamHolder() { if (p) p->Release(); } } stream;
        check(SUCCEEDED(CreateStreamOnHGlobal(nullptr, TRUE, &stream.p)), "Cannot encode editor image");
        const CLSID jpeg{0x557cf401, 0x1a04, 0x11d3, {0x9a, 0x73, 0x00, 0x00, 0xf8, 0x1e, 0xf3, 0x2e}};
        ULONG quality = 92;
        Gdiplus::EncoderParameters options{}; options.Count = 1;
        options.Parameter[0] = {Gdiplus::EncoderQuality, 1, Gdiplus::EncoderParameterValueTypeLong, &quality};
        check(bitmap.Save(stream.p, &jpeg, &options) == Gdiplus::Ok, "Cannot encode editor JPEG");
        STATSTG stat{}; check(SUCCEEDED(stream.p->Stat(&stat, STATFLAG_NONAME)) && stat.cbSize.QuadPart <= 3 * 1024 * 1024,
                             "Editor image exceeds 3 MiB frame limit");
        HGLOBAL memory{}; check(SUCCEEDED(GetHGlobalFromStream(stream.p, &memory)), "Cannot read editor image");
        const auto* bytes = static_cast<const unsigned char*>(GlobalLock(memory));
        check(bytes != nullptr, "Cannot read editor JPEG bytes");
        struct Unlock { HGLOBAL memory; ~Unlock() { GlobalUnlock(memory); } } unlock{memory};
        result["image"] = "data:image/jpeg;base64," + base64(bytes, size_t(stat.cbSize.QuadPart));
        return result;
    }
    void release_input() {
        if (!view) return;
        if (owns(pressed)) for (auto [bit, message] : {std::pair{1u, WM_LBUTTONUP}, {2u, WM_RBUTTONUP}, {4u, WM_MBUTTONUP}})
            if (buttons & bit) SendMessageW(pressed, UINT(message), 0, 0);
        buttons = 0; pressed = nullptr;
        if (owns(GetCapture())) ReleaseCapture();
        for (const auto& [id, key] : keys) { (void)id; view->onKeyUp(key.character, key.code, key.modifiers); }
        keys.clear(); view->onFocus(false);
        leave();
    }
    void input(const Json& event) {
        check(IsWindow(window), "Plugin editor window was closed");
        const auto type = event.at("type").get<std::string>();
        if (type == "release") { release_input(); return; }
        if (type == "pointer.leave") { leave(); return; }
        const auto modifiers = event.value("modifiers", 0);
        check(modifiers >= 0 && modifiers <= 15, "Invalid editor modifiers");
        if (type == "key.down" || type == "key.up") {
            const auto code = event.value("keyCode", 0), character = event.value("character", 0);
            check(code >= 0 && code <= 255 && character >= 0 && character <= 65535, "Invalid editor key");
            const auto id = code ? uint32_t(code) << 16 : uint32_t(character);
            view->onFocus(true);
            if (type == "key.down") {
                check(keys.contains(id) || keys.size() < 128, "Too many held editor keys");
                keys[id] = {char16(character), int16(code), int16(modifiers)};
                view->onKeyDown(char16(character), int16(code), int16(modifiers));
            } else { keys.erase(id); view->onKeyUp(char16(character), int16(code), int16(modifiers)); }
            return;
        }
        check(type == "pointer.down" || type == "pointer.up" || type == "pointer.move" || type == "wheel", "Unknown editor input event");
        const auto x = event.at("x").get<int>(), y = event.at("y").get<int>();
        check(x >= -32768 && x <= 32767 && y >= -32768 && y <= 32767, "Editor coordinates out of range");
        POINT point{LONG(x), LONG(y)};
        const bool inside = x >= 0 && y >= 0 && x < width && y < height;
        if (!inside) { leave(); if (!buttons) return; }
        auto child = owns(pressed) ? pressed : target(point);
        if (owns(GetCapture())) child = GetCapture();
        check(owns(child), "Plugin input target was removed");
        POINT local = point; MapWindowPoints(window, child, &local, 1);
        const auto position = MAKELPARAM(short(local.x), short(local.y));
        UINT message = WM_MOUSEMOVE;
        if (type == "pointer.down" || type == "pointer.up") {
            const auto button = event.value("button", 0); check(button >= 0 && button <= 2, "Unsupported editor pointer button");
            const unsigned bit = button == 0 ? 1 : button == 1 ? 4 : 2;
            const bool down = type == "pointer.down";
            if (down) { buttons |= bit; pressed = child; view->onFocus(true); }
            else buttons &= ~bit;
            message = button == 0 ? (down ? WM_LBUTTONDOWN : WM_LBUTTONUP) : button == 1 ? (down ? WM_MBUTTONDOWN : WM_MBUTTONUP) : (down ? WM_RBUTTONDOWN : WM_RBUTTONUP);
            if (down && event.value("doubleClick", false)) message += WM_LBUTTONDBLCLK - WM_LBUTTONDOWN;
        }
        // Set only this thread's keyboard state for frameworks using GetKeyState.
        struct KeyboardState {
            BYTE previous[256]{}; bool valid{GetKeyboardState(previous) != FALSE};
            ~KeyboardState() { if (valid) SetKeyboardState(previous); }
        } keyboard;
        BYTE state[256]{};
        state[VK_SHIFT] = modifiers & kShiftKey ? 128 : 0; state[VK_CONTROL] = modifiers & kCommandKey ? 128 : 0;
        state[VK_MENU] = modifiers & kAlternateKey ? 128 : 0;
        state[VK_LBUTTON] = buttons & 1 ? 128 : 0; state[VK_RBUTTON] = buttons & 2 ? 128 : 0; state[VK_MBUTTON] = buttons & 4 ? 128 : 0;
        SetKeyboardState(state);
        WPARAM flags = (buttons & 1 ? MK_LBUTTON : 0) | (buttons & 2 ? MK_RBUTTON : 0) | (buttons & 4 ? MK_MBUTTON : 0) |
                       (modifiers & kShiftKey ? MK_SHIFT : 0) | (modifiers & kCommandKey ? MK_CONTROL : 0);
        if (inside) move(child, point, flags);
        if (type == "wheel") {
            const auto delta = event.at("delta").get<double>(); check(std::isfinite(delta) && std::abs(delta) <= 1200, "Invalid wheel distance");
            ClientToScreen(window, &point);
            SendMessageW(child, WM_MOUSEWHEEL, MAKEWPARAM(flags, short(delta)), MAKELPARAM(short(point.x), short(point.y)));
        } else SendMessageW(child, message, flags, position);
        if (!buttons && type == "pointer.up") { pressed = nullptr; if (owns(GetCapture())) ReleaseCapture(); }
    }
};
}
