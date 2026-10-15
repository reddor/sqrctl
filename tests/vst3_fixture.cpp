// A real VST3 DLL exercising factory discovery, component/controller lifecycle,
// bus negotiation, state, parameter changes, MIDI and transport across the ABI.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include "../hosts/vst3/support.hpp"
#include "pluginterfaces/gui/iplugview.h"
#include "pluginterfaces/base/keycodes.h"
#include <cmath>
#include <cstdlib>
#include <functional>
using namespace sqrctl::vst3;
namespace {
DECLARE_UID(effect_id, 0x12345678, 0x12345678, 0x12345678, 0x12345670)
DECLARE_UID(instrument_id, 0x12345678, 0x12345678, 0x12345678, 0x12345671)
DECLARE_UID(controller_id, 0x12345678, 0x12345678, 0x12345678, 0x12345672)
class View final : public IPlugView {
    uint32 refs{1}; HWND window{}; WNDPROC original{}; IPlugFrame* frame{};
    ViewRect size{0, 0, 480, 240};
    bool inside{}, hovering{}, tracking{};
    std::function<double()> value;
    std::function<void(double)> edit;
    static LRESULT CALLBACK procedure(HWND hwnd, UINT message, WPARAM w, LPARAM l) {
        auto* self = reinterpret_cast<View*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
        if (!self) return DefWindowProcW(hwnd, message, w, l);
        if (message == WM_PAINT || message == WM_PRINTCLIENT) {
            PAINTSTRUCT paint{}; HDC dc = message == WM_PAINT ? BeginPaint(hwnd, &paint) : reinterpret_cast<HDC>(w);
            RECT area{}; GetClientRect(hwnd, &area); auto brush = CreateSolidBrush(RGB(24, 32, 48));
            FillRect(dc, &area, brush); DeleteObject(brush);
            area.right = LONG(self->value() * self->size.getWidth()); area.top = 80; area.bottom = 160;
            brush = CreateSolidBrush(RGB(40, 190, 140)); FillRect(dc, &area, brush); DeleteObject(brush);
            SetTextColor(dc, RGB(255, 255, 255)); SetBkMode(dc, TRANSPARENT);
            const auto label = std::wstring(L"SQRCTL native VST3 fixture — Gain ") + std::to_wstring(self->value());
            TextOutW(dc, 12, 24, label.c_str(), int(label.size()));
            RECT hover{8, 180, 72, 220};
            brush = CreateSolidBrush(self->hovering ? RGB(240, 200, 40) : self->inside ? RGB(40, 190, 140) : RGB(24, 32, 48));
            FillRect(dc, &hover, brush); DeleteObject(brush);
            if (message == WM_PAINT) EndPaint(hwnd, &paint);
            return 0;
        }
        if (message == WM_MOUSEMOVE) {
            self->inside = true; self->hovering = false;
            if (!self->tracking) {
                // On an off-desktop window this normally produces an immediate
                // WM_MOUSELEAVE from the physical cursor, despite remote input.
                TRACKMOUSEEVENT tracking{sizeof(tracking), TME_HOVER | TME_LEAVE, hwnd, HOVER_DEFAULT};
                TrackMouseEvent(&tracking); self->tracking = true;
            }
            InvalidateRect(hwnd, nullptr, FALSE);
        }
        if (message == WM_MOUSELEAVE || message == WM_MOUSEHOVER) {
            self->inside = message == WM_MOUSEHOVER; self->hovering = self->inside; self->tracking = false;
            InvalidateRect(hwnd, nullptr, FALSE); return 0;
        }
        if (message == WM_LBUTTONDOWN || (message == WM_MOUSEMOVE && (w & MK_LBUTTON))) {
            self->edit(std::clamp(double(short(LOWORD(l))) / self->size.getWidth(), 0.0, 1.0));
            InvalidateRect(hwnd, nullptr, FALSE); return 0;
        }
        if (message == WM_MOUSEWHEEL) {
            self->edit(std::clamp(self->value() + double(short(HIWORD(w))) / 1200, 0.0, 1.0));
            InvalidateRect(hwnd, nullptr, FALSE); return 0;
        }
        return CallWindowProcW(self->original, hwnd, message, w, l);
    }
  public:
    View(std::function<double()> get, std::function<void(double)> set) : value(std::move(get)), edit(std::move(set)) {}
    ~View() { if (window || frame) std::abort(); }
    uint32 PLUGIN_API addRef() override { return ++refs; }
    uint32 PLUGIN_API release() override { const auto n = --refs; if (!n) delete this; return n; }
    tresult PLUGIN_API queryInterface(const TUID id, void** object) override {
        *object = nullptr; if (!equal(id, IPlugView_iid) && !equal(id, FUnknown_iid)) return kNoInterface;
        *object = static_cast<IPlugView*>(this); addRef(); return kResultOk;
    }
    tresult PLUGIN_API isPlatformTypeSupported(FIDString type) override { return std::strcmp(type, kPlatformTypeHWND) == 0 ? kResultTrue : kResultFalse; }
    tresult PLUGIN_API attached(void* parent, FIDString type) override {
        if (!frame || isPlatformTypeSupported(type) != kResultTrue) return kResultFalse;
        window = CreateWindowExW(0, L"STATIC", L"", WS_CHILD | WS_VISIBLE, 0, 0, size.right, size.bottom,
            static_cast<HWND>(parent), nullptr, GetModuleHandleW(nullptr), nullptr);
        if (!window) return kResultFalse;
        SetWindowLongPtrW(window, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(this));
        original = reinterpret_cast<WNDPROC>(SetWindowLongPtrW(window, GWLP_WNDPROC, reinterpret_cast<LONG_PTR>(procedure)));
        return kResultOk;
    }
    tresult PLUGIN_API removed() override { DestroyWindow(window); window = nullptr; return kResultOk; }
    tresult PLUGIN_API onWheel(float distance) override { edit(std::clamp(value() + distance * .1, 0.0, 1.0)); return kResultTrue; }
    tresult PLUGIN_API onKeyDown(char16 key, int16 code, int16) override {
        if (key == u'r' && frame) { ViewRect next{0, 0, 640, 320}; return frame->resizeView(this, &next); }
        if (code != KEY_UP && code != KEY_DOWN) return kResultFalse;
        edit(std::clamp(value() + (code == KEY_UP ? .1 : -.1), 0.0, 1.0));
        InvalidateRect(window, nullptr, FALSE); return kResultTrue;
    }
    tresult PLUGIN_API onKeyUp(char16, int16, int16) override { return kResultTrue; }
    tresult PLUGIN_API getSize(ViewRect* rect) override { *rect = size; return kResultOk; }
    tresult PLUGIN_API onSize(ViewRect* rect) override {
        size = *rect; if (window) SetWindowPos(window, nullptr, 0, 0, size.right, size.bottom, SWP_NOZORDER | SWP_NOACTIVATE);
        return kResultOk;
    }
    tresult PLUGIN_API onFocus(TBool) override { return kResultOk; }
    tresult PLUGIN_API setFrame(IPlugFrame* next) override { if (frame) frame->release(); frame = next; if (frame) frame->addRef(); return kResultOk; }
    tresult PLUGIN_API canResize() override { return kResultTrue; }
    tresult PLUGIN_API checkSizeConstraint(ViewRect*) override { return kResultTrue; }
};
class Plugin final : public IComponent, public IAudioProcessor, public IEditController, public IMidiMapping, public IConnectionPoint {
    std::atomic<uint32> refs{1}; bool instrument{}, controller_only{}, initialized{}, active{}, processing{}, gate{};
    double gain{.5}; int32 block{}; float held{};
    double controller_gain{.5}; IComponentHandler* handler{};
    IConnectionPoint* peer{};
  public:
    explicit Plugin(bool synth, bool control = false) : instrument(synth), controller_only(control) {}
    ~Plugin() { if (peer || active || processing || initialized) std::abort(); }
    uint32 PLUGIN_API addRef() override { return ++refs; }
    uint32 PLUGIN_API release() override { auto n = --refs; if (!n) delete this; return n; }
    tresult PLUGIN_API queryInterface(const TUID iid, void** obj) override {
        *obj = nullptr;
        if (equal(iid, FUnknown_iid) || equal(iid, IPluginBase_iid) || equal(iid, IComponent_iid)) *obj = static_cast<IComponent*>(this);
        else if (equal(iid, IAudioProcessor_iid)) *obj = static_cast<IAudioProcessor*>(this);
        else if (equal(iid, IEditController_iid) && (instrument || controller_only)) *obj = static_cast<IEditController*>(this);
        else if (equal(iid, IMidiMapping_iid)) *obj = static_cast<IMidiMapping*>(this);
        else if (equal(iid, IConnectionPoint_iid)) *obj = static_cast<IConnectionPoint*>(this);
        if (!*obj) return kNoInterface; addRef(); return kResultOk;
    }
    tresult PLUGIN_API initialize(FUnknown* context) override {
        if (initialized) return kResultFalse;
        Ptr<IHostApplication> host; host.query(context, IHostApplication_iid);
        if (!host) return kResultFalse;
        String128 name{}; if (host->getName(name) != kResultOk) return kResultFalse;
        initialized = true; return kResultOk;
    }
    tresult PLUGIN_API terminate() override { if (active || processing) return kResultFalse; initialized = false; return kResultOk; }
    tresult PLUGIN_API getControllerClassId(TUID id) override {
        if (initialized || instrument) return kResultFalse;
        std::memcpy(id, controller_id, 16); return kResultOk;
    }
    tresult PLUGIN_API setIoMode(IoMode) override { return kResultOk; }
    int32 PLUGIN_API getBusCount(MediaType type, BusDirection dir) override {
        return type == kAudio ? (instrument && dir == kInput ? 0 : 1) : (instrument && dir == kInput ? 1 : 0);
    }
    tresult PLUGIN_API getBusInfo(MediaType type, BusDirection dir, int32 index, BusInfo& info) override {
        if (index || !getBusCount(type, dir)) return kInvalidArgument;
        info = {}; info.mediaType = type; info.direction = dir; info.channelCount = type == kAudio ? 2 : 16;
        info.busType = kMain; info.flags = BusInfo::kDefaultActive; return kResultOk;
    }
    tresult PLUGIN_API getRoutingInfo(RoutingInfo&, RoutingInfo&) override { return kNotImplemented; }
    tresult PLUGIN_API activateBus(MediaType, BusDirection, int32, TBool) override { return kResultOk; }
    tresult PLUGIN_API setActive(TBool value) override { if (!initialized || (value && !block)) return kResultFalse; active = value; return kResultOk; }
    tresult PLUGIN_API setState(IBStream* stream) override {
        int32 read{}; const auto result = stream->read(&gain, sizeof(gain), &read);
        controller_gain = gain; return result == kResultOk && read == sizeof(gain) ? kResultOk : kResultFalse;
    }
    tresult PLUGIN_API getState(IBStream* stream) override { return stream->write(&gain, sizeof(gain), nullptr); }
    tresult PLUGIN_API setBusArrangements(SpeakerArrangement*, int32 in, SpeakerArrangement* out, int32 outs) override {
        return in == (instrument ? 0 : 1) && outs == 1 && out[0] == SpeakerArr::kStereo ? kResultOk : kResultFalse;
    }
    tresult PLUGIN_API getBusArrangement(BusDirection, int32, SpeakerArrangement& arr) override { arr = SpeakerArr::kStereo; return kResultOk; }
    tresult PLUGIN_API canProcessSampleSize(int32 size) override { return size == kSample32 ? kResultOk : kResultFalse; }
    uint32 PLUGIN_API getLatencySamples() override { return 0; }
    tresult PLUGIN_API setupProcessing(ProcessSetup& setup) override {
        if (active || setup.symbolicSampleSize != kSample32 || setup.sampleRate < 8000) return kResultFalse;
        block = setup.maxSamplesPerBlock; return kResultOk;
    }
    tresult PLUGIN_API setProcessing(TBool value) override { if (value && !active) return kResultFalse; processing = value; return kResultOk; }
    uint32 PLUGIN_API getTailSamples() override { return 0; }
    tresult PLUGIN_API process(ProcessData& data) override {
        if (!processing || data.numSamples > block || !data.processContext || data.numOutputs != 1 ||
            !(data.processContext->state & ProcessContext::kTempoValid)) return kResultFalse;
        if (data.inputParameterChanges) for (int32 i = 0; i < data.inputParameterChanges->getParameterCount(); ++i) {
            auto q = data.inputParameterChanges->getParameterData(i); int32 offset{}; double value{};
            if (q->getParameterId() == 7 && q->getPoint(q->getPointCount() - 1, offset, value) == kResultOk) gain = value;
        }
        if (data.inputEvents) for (int32 i = 0; i < data.inputEvents->getEventCount(); ++i) {
            Steinberg::Vst::Event e{}; data.inputEvents->getEvent(i, e);
            if (e.type == Steinberg::Vst::Event::kNoteOnEvent) { gate = true; held = e.noteOn.velocity; }
            if (e.type == Steinberg::Vst::Event::kNoteOffEvent) gate = false;
        }
        for (int32 c = 0; c < 2; ++c) for (int32 i = 0; i < data.numSamples; ++i)
            data.outputs[0].channelBuffers32[c][i] = float(gain) * (instrument ? (gate ? held : 0.f) : data.inputs[0].channelBuffers32[c][i]);
        return kResultOk;
    }
    tresult PLUGIN_API setComponentState(IBStream* stream) override { return setState(stream); }
    int32 PLUGIN_API getParameterCount() override { return 1; }
    tresult PLUGIN_API getParameterInfo(int32 index, ParameterInfo& info) override {
        if (index) return kInvalidArgument; info = {}; info.id = 7; info.defaultNormalizedValue = .5;
        info.flags = ParameterInfo::kCanAutomate; std::copy_n(u"Gain", 5, info.title); return kResultOk;
    }
    tresult PLUGIN_API getParamStringByValue(ParamID, ParamValue, String128) override { return kNotImplemented; }
    tresult PLUGIN_API getParamValueByString(ParamID, TChar*, ParamValue&) override { return kNotImplemented; }
    ParamValue PLUGIN_API normalizedParamToPlain(ParamID, ParamValue value) override { return value; }
    ParamValue PLUGIN_API plainParamToNormalized(ParamID, ParamValue value) override { return value; }
    ParamValue PLUGIN_API getParamNormalized(ParamID) override { return controller_gain; }
    tresult PLUGIN_API setParamNormalized(ParamID, ParamValue value) override { controller_gain = value; return kResultOk; }
    tresult PLUGIN_API setComponentHandler(IComponentHandler* next) override {
        if (handler) handler->release(); handler = next; if (handler) handler->addRef(); return kResultOk;
    }
    IPlugView* PLUGIN_API createView(FIDString name) override {
        if (instrument || std::strcmp(name, ViewType::kEditor)) return nullptr;
        return new View([this] { return controller_gain; }, [this](double value) {
            controller_gain = value;
            if (handler) { handler->beginEdit(7); handler->performEdit(7, value); handler->endEdit(7); }
        });
    }
    tresult PLUGIN_API getMidiControllerAssignment(int32, int16, CtrlNumber cc, ParamID& id) override {
        if (cc != 1) return kResultFalse; id = 7; return kResultOk;
    }
    tresult PLUGIN_API connect(IConnectionPoint* other) override {
        if (other == static_cast<IConnectionPoint*>(this) || peer) std::abort();
        peer = other; peer->addRef(); return kResultOk;
    }
    tresult PLUGIN_API disconnect(IConnectionPoint* other) override {
        if (other != peer) return kInvalidArgument;
        peer->release(); peer = nullptr; return kResultOk;
    }
    tresult PLUGIN_API notify(IMessage*) override { return kResultOk; }
};
class Factory final : public IPluginFactory {
  public:
    SQR_VST_EMBEDDED(IPluginFactory)
    tresult PLUGIN_API getFactoryInfo(PFactoryInfo* info) override { *info = {}; std::strcpy(info->vendor, "SQRCTL tests"); return kResultOk; }
    int32 PLUGIN_API countClasses() override { return 2; }
    tresult PLUGIN_API getClassInfo(int32 index, PClassInfo* info) override {
        if (index < 0 || index > 1) return kInvalidArgument; *info = {};
        std::memcpy(info->cid, index ? instrument_id : effect_id, 16);
        std::strcpy(info->category, kVstAudioEffectClass); std::strcpy(info->name, index ? "SQRCTL Test Instrument" : "SQRCTL Test Gain");
        info->cardinality = PClassInfo::kManyInstances; return kResultOk;
    }
    tresult PLUGIN_API createInstance(FIDString cid, FIDString iid, void** obj) override {
        *obj = nullptr; if (!equal(cid, effect_id) && !equal(cid, instrument_id) && !equal(cid, controller_id)) return kInvalidArgument;
        auto plugin = new Plugin(equal(cid, instrument_id), equal(cid, controller_id)); auto result = plugin->queryInterface(iid, obj); plugin->release(); return result;
    }
};
}
extern "C" {
SMTG_EXPORT_SYMBOL bool InitDll() { return true; }
SMTG_EXPORT_SYMBOL bool ExitDll() { return true; }
SMTG_EXPORT_SYMBOL IPluginFactory* PLUGIN_API GetPluginFactory() { static Factory factory; return &factory; }
}
