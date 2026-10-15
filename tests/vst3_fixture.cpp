// A real VST3 DLL exercising factory discovery, component/controller lifecycle,
// bus negotiation, state, parameter changes, MIDI and transport across the ABI.
#include "../hosts/vst3/support.hpp"
#include <cmath>
#include <cstdlib>
using namespace sqrctl::vst3;
namespace {
DECLARE_UID(effect_id, 0x12345678, 0x12345678, 0x12345678, 0x12345670)
DECLARE_UID(instrument_id, 0x12345678, 0x12345678, 0x12345678, 0x12345671)
DECLARE_UID(controller_id, 0x12345678, 0x12345678, 0x12345678, 0x12345672)
class Plugin final : public IComponent, public IAudioProcessor, public IEditController, public IMidiMapping, public IConnectionPoint {
    std::atomic<uint32> refs{1}; bool instrument{}, controller_only{}, initialized{}, active{}, processing{}, gate{};
    double gain{.5}; int32 block{}; float held{};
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
        int32 read{}; return stream->read(&gain, sizeof(gain), &read) == kResultOk && read == sizeof(gain) ? kResultOk : kResultFalse;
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
    ParamValue PLUGIN_API getParamNormalized(ParamID) override { return gain; }
    tresult PLUGIN_API setParamNormalized(ParamID, ParamValue value) override { gain = value; return kResultOk; }
    tresult PLUGIN_API setComponentHandler(IComponentHandler*) override { return kResultOk; }
    IPlugView* PLUGIN_API createView(FIDString) override { return nullptr; }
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
