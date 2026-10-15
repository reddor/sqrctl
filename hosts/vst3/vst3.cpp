#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <objbase.h>
#include "sqrctl/native_plugins.hpp"
#include "support.hpp"
#include <filesystem>
#include <cmath>
#include <cstdlib>
#include <cwctype>
#include <set>

namespace sqrctl::vst3 {
namespace fs = std::filesystem;
void check(bool ok, const char* message) { if (!ok) throw Error("vst3_error", message); }
std::string utf8(const std::wstring& text) {
    if (text.empty()) return {};
    int size = WideCharToMultiByte(CP_UTF8, 0, text.data(), int(text.size()), nullptr, 0, nullptr, nullptr);
    std::string result(size_t(size), '\0');
    WideCharToMultiByte(CP_UTF8, 0, text.data(), int(text.size()), result.data(), size, nullptr, nullptr);
    return result;
}
std::string title(const TChar* text) {
    size_t n = 0; while (n < 128 && text[n]) ++n;
    return utf8(std::wstring(reinterpret_cast<const wchar_t*>(text), n));
}
std::string hex(const char* data, size_t size) {
    constexpr char digits[] = "0123456789ABCDEF"; std::string out;
    for (size_t i = 0; i < size; ++i) { auto c = uint8_t(data[i]); out += digits[c >> 4]; out += digits[c & 15]; }
    return out;
}
struct Module {
    HMODULE handle{}; bool entered{}; Ptr<IPluginFactory> factory;
    ~Module() {
        factory.reset();
        if (handle) {
            if (entered) if (auto exit = reinterpret_cast<bool (*)()>(GetProcAddress(handle, "ExitDll"))) exit();
            FreeLibrary(handle);
        }
    }
    void open(const fs::path& file, Host& host) {
        handle = LoadLibraryExW(file.c_str(), nullptr, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_DEFAULT_DIRS);
        if (!handle) throw Error("vst3_error", "Cannot load VST3 module (check architecture and dependencies); Windows error " + std::to_string(GetLastError()));
        if (auto entry = reinterpret_cast<bool (*)()>(GetProcAddress(handle, "InitDll"))) {
            check(entry(), "VST3 InitDll failed"); entered = true;
        }
        auto get = reinterpret_cast<IPluginFactory* (PLUGIN_API*)()>(GetProcAddress(handle, "GetPluginFactory"));
        check(get != nullptr && (factory.p = get()) != nullptr, "Module has no VST3 factory");
        Ptr<IPluginFactory3> factory3; factory3.query(factory.p, IPluginFactory3_iid);
        if (factory3) factory3->setHostContext(&host);
    }
};
struct Entry {
    fs::path file; std::array<char, 16> cid{}; std::string id, name;
};
struct Handler final : IComponentHandler {
    SQR_VST_EMBEDDED(IComponentHandler)
    tresult PLUGIN_API beginEdit(ParamID) override { return kNotImplemented; }
    tresult PLUGIN_API performEdit(ParamID, ParamValue) override { return kNotImplemented; }
    tresult PLUGIN_API endEdit(ParamID) override { return kNotImplemented; }
    // Dynamic bus/latency changes need a new prepared instance. Do not claim to
    // support them while a plan is in use on another thread.
    tresult PLUGIN_API restartComponent(int32) override { return kNotImplemented; }
};
class Instance final : public NativeProcessor {
    std::shared_ptr<Module> module;
    Handler handler;
    Ptr<IComponent> component;
    Ptr<IAudioProcessor> processor;
    Ptr<IEditController> controller;
    Ptr<IConnectionPoint> component_connection, controller_connection;
    bool initialized{}, controller_initialized{}, connected{}, active{}, processing{}, accepts_events{};
    float sample_rate;
    struct Bus {
        std::array<std::array<float, render_quantum>, max_channels> samples{};
        std::array<float*, max_channels> pointers{};
    };
    std::vector<Bus> input_storage, output_storage;
    std::vector<AudioBusBuffers> inputs, outputs;
    Events events;
    Parameters parameters;
    std::array<std::array<ParamID, 130>, 16> midi_map{};
    std::array<std::array<bool, 128>, 16> held{};
    bool overflow{};
    Json info;
    void buses(BusDirection direction, std::vector<Bus>& storage, std::vector<AudioBusBuffers>& buffers) {
        const auto count = component->getBusCount(kAudio, direction);
        check(count >= 0 && count <= 16, "Unsupported VST3 bus count");
        check(direction != kOutput || count > 0, "VST3 needs an audio output bus");
        storage.resize(size_t(count)); buffers.resize(size_t(count));
        for (int32 i = 0; i < count; ++i) {
            BusInfo bus{}; check(component->getBusInfo(kAudio, direction, i, bus) == kResultOk, "Cannot read VST3 audio bus");
            check(bus.channelCount >= 0 && bus.channelCount <= int32(max_channels), "Unsupported VST3 bus width");
            if (i == 0) check(bus.busType == kMain && bus.channelCount >= 1 && bus.channelCount <= 2,
                              "VST3 main buses must be mono or stereo");
            auto& data = storage[size_t(i)];
            for (size_t c = 0; c < max_channels; ++c) data.pointers[c] = data.samples[c].data();
            buffers[size_t(i)].numChannels = bus.channelCount;
            buffers[size_t(i)].channelBuffers32 = data.pointers.data();
            auto result = component->activateBus(kAudio, direction, i, i == 0);
            if (i == 0) check(result == kResultOk, "Cannot activate VST3 audio bus");
        }
    }
  public:
    Instance(std::shared_ptr<Module> mod, float sr) : module(std::move(mod)), sample_rate(sr) {}
    void init(const Entry& entry, Host& host, const std::string& stateHex) {
        check(module->factory->createInstance(entry.cid.data(), IComponent_iid, reinterpret_cast<void**>(&component.p)) == kResultOk && component,
              "Cannot create VST3 component");
        TUID controller_id{};
        const bool has_controller_id = component->getControllerClassId(controller_id) == kResultOk;
        component->setIoMode(kSimple);
        check(component->initialize(&host) == kResultOk, "Cannot initialize VST3 component"); initialized = true;
        processor.query(component.p, IAudioProcessor_iid);
        check(bool(processor) && processor->canProcessSampleSize(kSample32) == kResultOk, "VST3 requires 32-bit float audio support");
        controller.query(component.p, IEditController_iid);
        if (!controller) {
            if (has_controller_id) {
                check(module->factory->createInstance(controller_id, IEditController_iid, reinterpret_cast<void**>(&controller.p)) == kResultOk && controller,
                      "Cannot create VST3 controller");
                check(controller->initialize(&host) == kResultOk, "Cannot initialize VST3 controller"); controller_initialized = true;
            }
        }
        if (controller) {
            controller->setComponentHandler(&handler);
            // Integrated controllers already share their component. Connecting
            // an integrated IConnectionPoint to itself can cause message loops.
            if (controller_initialized) {
                component_connection.query(component.p, IConnectionPoint_iid);
                controller_connection.query(controller.p, IConnectionPoint_iid);
            }
            if (component_connection && controller_connection) {
                component_connection->connect(controller_connection.p);
                controller_connection->connect(component_connection.p); connected = true;
            }
        }
        Stream state;
        if (!stateHex.empty()) {
            check(stateHex.size() <= 512 * 1024 && stateHex.size() % 2 == 0, "Invalid VST3 state size");
            auto digit = [](char c) -> int { if (c >= '0' && c <= '9') return c - '0'; if (c >= 'A' && c <= 'F') return c - 'A' + 10; if (c >= 'a' && c <= 'f') return c - 'a' + 10; return -1; };
            for (size_t i = 0; i < stateHex.size(); i += 2) {
                int a = digit(stateHex[i]), b = digit(stateHex[i + 1]); check(a >= 0 && b >= 0, "Invalid VST3 state hex");
                state.bytes.push_back(char(a * 16 + b));
            }
            check(component->setState(&state) == kResultOk, "VST3 rejected saved state");
        }
        state.bytes.clear(); state.position = 0;
        const bool saved = component->getState(&state) == kResultOk;
        if (saved && controller) { state.position = 0; controller->setComponentState(&state); }
        info = {{"id", entry.id}, {"name", entry.name}, {"controls", Json::array()}};
        if (saved && state.bytes.size() <= 256 * 1024) info["stateHex"] = hex(state.bytes.data(), state.bytes.size());
        std::vector<ParamID> ids;
        if (controller) {
            const auto count = controller->getParameterCount();
            check(count >= 0 && count <= 16384, "Unsupported VST3 parameter count");
            for (int32 i = 0; i < count; ++i) {
                ParameterInfo param{};
                if (controller->getParameterInfo(i, param) != kResultOk) continue;
                ids.push_back(param.id);
                if (!(param.flags & ParameterInfo::kIsReadOnly)) {
                    auto value = controller->getParamNormalized(param.id);
                    if (!std::isfinite(value)) value = param.defaultNormalizedValue;
                    info["controls"].push_back({{"id", param.id}, {"name", title(param.title)},
                        {"unit", title(param.units)}, {"default", std::clamp(value, 0.0, 1.0)}, {"steps", param.stepCount}});
                }
            }
        }
        for (auto& channel : midi_map) channel.fill(kNoParamId);
        Ptr<IMidiMapping> mapping; mapping.query(controller.p, IMidiMapping_iid);
        if (mapping) for (int16 ch = 0; ch < 16; ++ch) for (int16 cc = 0; cc < 130; ++cc) {
            ParamID id{};
            if (mapping->getMidiControllerAssignment(0, ch, cc, id) == kResultOk) {
                midi_map[size_t(ch)][size_t(cc)] = id; ids.push_back(id);
            }
        }
        std::sort(ids.begin(), ids.end()); ids.erase(std::unique(ids.begin(), ids.end()), ids.end()); parameters.init(ids);
        // Request stereo when there is only one main bus; otherwise preserve the
        // plugin's layout and disable auxiliary buses.
        auto inCount = component->getBusCount(kAudio, kInput), outCount = component->getBusCount(kAudio, kOutput);
        if (inCount <= 1 && outCount == 1) {
            SpeakerArrangement stereo = SpeakerArr::kStereo;
            processor->setBusArrangements(inCount ? &stereo : nullptr, inCount, &stereo, 1);
        }
        buses(kInput, input_storage, inputs); buses(kOutput, output_storage, outputs);
        for (auto direction : {kInput, kOutput}) {
            const auto count = component->getBusCount(kEvent, direction);
            check(count >= 0 && count <= 16, "Unsupported VST3 event bus count");
            if (direction == kInput) accepts_events = count != 0;
            for (int32 i = 0; i < count; ++i) component->activateBus(kEvent, direction, i, direction == kInput && i == 0);
        }
        ProcessSetup setup{kRealtime, kSample32, int32(render_quantum), sr_value()};
        check(processor->setupProcessing(setup) == kResultOk, "VST3 setupProcessing failed");
        info["latencySamples"] = processor->getLatencySamples();
        check(component->setActive(true) == kResultOk, "Cannot activate VST3 component"); active = true;
        // setProcessing is deferred to the first audio call (same thread as process).
    }
    double sr_value() const { return double(sample_rate); }
    const Json& description() const { return info; }
    ~Instance() override {
        // The renderer retires plans on the control thread after audio ownership ends.
        if (processing) processor->setProcessing(false);
        if (active) component->setActive(false);
        if (connected) {
            component_connection->disconnect(controller_connection.p);
            controller_connection->disconnect(component_connection.p);
        }
        component_connection.reset(); controller_connection.reset();
        if (controller) controller->setComponentHandler(nullptr);
        if (controller_initialized) controller->terminate();
        controller.reset(); processor.reset();
        if (initialized) component->terminate();
        component.reset();
    }
    void parameter(uint32_t id, float value) noexcept override { parameters.author(id, value); }
    void midi(uint32_t data) noexcept override {
        const auto status = data & 0xf0, ch = data & 15, a = (data >> 8) & 127, b = (data >> 16) & 127;
        Steinberg::Vst::Event e{}; e.busIndex = 0; e.sampleOffset = 0;
        if (status == 0x90 && b) {
            e.type = Steinberg::Vst::Event::kNoteOnEvent;
            e.noteOn = {int16(ch), int16(a), 0, float(b) / 127, 0, -1}; held[ch][a] = true;
        } else if (status == 0x80 || status == 0x90) {
            e.type = Steinberg::Vst::Event::kNoteOffEvent;
            e.noteOff = {int16(ch), int16(a), float(b) / 127, -1, 0}; held[ch][a] = false;
        } else if (status == 0xa0) {
            e.type = Steinberg::Vst::Event::kPolyPressureEvent; e.polyPressure = {int16(ch), int16(a), float(b) / 127, -1};
        } else {
            auto cc = status == 0xb0 ? a : status == 0xd0 ? 128u : status == 0xe0 ? 129u : 130u;
            if (cc < 130 && midi_map[ch][cc] != kNoParamId)
                parameters.set(midi_map[ch][cc], status == 0xe0 ? double(a | (b << 7)) / 16383 : double(status == 0xd0 ? a : b) / 127);
            if (status == 0xb0 && (a == 120 || a == 123)) panic();
            return;
        }
        if (accepts_events && events.addEvent(e) != kResultOk) overflow = true;
    }
    void panic() noexcept override {
        // Clear pending note-ons as well as releasing every possibly held note.
        events.count = 0; overflow = false;
        for (uint32_t ch = 0; ch < 16; ++ch) {
            for (auto cc : {64, 66, 69, 120, 123})
                if (midi_map[ch][size_t(cc)] != kNoParamId) parameters.set(midi_map[ch][size_t(cc)], 0);
            for (uint32_t note = 0; note < 128; ++note) {
                midi(0x80 | ch | (note << 8));
                held[ch][note] = false;
            }
        }
    }
    void process(const float* const* input, float* const* output, uint32_t frames,
                 uint64_t frame, double beat, float tempo, bool playing) noexcept override {
        std::fill_n(output[0], frames, 0); std::fill_n(output[1], frames, 0);
        if (!processing) { if (processor->setProcessing(true) != kResultOk) return; processing = true; }
        if (overflow) panic();
        for (size_t b = 0; b < inputs.size(); ++b) {
            inputs[b].silenceFlags = b ? ~uint64(0) : 0;
            for (int32 c = 0; c < inputs[b].numChannels; ++c) {
                auto* dst = input_storage[b].pointers[size_t(c)];
                if (b) std::fill_n(dst, frames, 0);
                else for (uint32_t i = 0; i < frames; ++i)
                    dst[i] = inputs[b].numChannels == 1 ? (input[0][i] + input[1][i]) * .5f : input[size_t(c)][i];
            }
        }
        for (size_t b = 0; b < outputs.size(); ++b) {
            outputs[b].silenceFlags = 0;
            for (int32 c = 0; c < outputs[b].numChannels; ++c) std::fill_n(output_storage[b].pointers[size_t(c)], frames, 0);
        }
        ProcessContext context{};
        context.state = ProcessContext::kTempoValid | ProcessContext::kProjectTimeMusicValid | ProcessContext::kTimeSigValid | ProcessContext::kContTimeValid;
        if (playing) context.state |= ProcessContext::kPlaying;
        context.sampleRate = sample_rate; context.projectTimeSamples = int64(beat * 60.0 / tempo * sample_rate);
        context.continousTimeSamples = int64(frame); context.projectTimeMusic = beat;
        context.tempo = tempo; context.timeSigNumerator = 4; context.timeSigDenominator = 4;
        ProcessData data{}; data.processMode = kRealtime; data.symbolicSampleSize = kSample32; data.numSamples = int32(frames);
        data.numInputs = int32(inputs.size()); data.inputs = inputs.data(); data.numOutputs = int32(outputs.size()); data.outputs = outputs.data();
        data.inputEvents = accepts_events ? &events : nullptr; data.inputParameterChanges = &parameters; data.processContext = &context;
        if (processor->process(data) == kResultOk) for (size_t c = 0; c < 2; ++c) {
            const auto channel = outputs[0].numChannels == 1 ? 0 : c;
            if (!(outputs[0].silenceFlags & (uint64(1) << channel))) std::copy_n(output_storage[0].pointers[channel], frames, output[c]);
        }
        events.count = 0; parameters.clear();
    }
};
class Plugins final : public NativePlugins {
    float sample_rate;
    HRESULT com;
    Host host;
    bool scanned{};
    std::map<std::string, Entry> entries;
    std::map<fs::path, std::weak_ptr<Module>> modules;
    std::map<std::string, std::weak_ptr<Instance>> instances;
    Json errors = Json::array();
    std::shared_ptr<Module> module(const fs::path& file) {
        if (auto existing = modules[file].lock()) return existing;
        auto result = std::make_shared<Module>(); result->open(file, host); modules[file] = result; return result;
    }
    void scan() {
        if (scanned) return;
        scanned = true;
        std::set<fs::path> roots, files;
        if (auto common = _wgetenv(L"CommonProgramFiles")) roots.insert(fs::path(common) / L"VST3");
        if (auto local = _wgetenv(L"LOCALAPPDATA")) roots.insert(fs::path(local) / L"Programs/Common/VST3");
        // Operator-controlled search paths only; JSON cannot load arbitrary DLLs.
        if (auto extra = _wgetenv(L"SQRCTL_VST3_PATH")) {
            std::wstring paths(extra); size_t start = 0;
            while (start < paths.size()) { auto end = paths.find(L';', start); auto path = paths.substr(start, end - start);
                if (!path.empty()) roots.insert(path); if (end == std::wstring::npos) break; start = end + 1; }
        }
        for (const auto& root : roots) {
            std::error_code error;
            for (fs::recursive_directory_iterator it(root, fs::directory_options::skip_permission_denied, error), end; it != end; it.increment(error)) {
                if (error) break;
                auto path = it->path(); auto ext = path.extension().wstring();
                std::transform(ext.begin(), ext.end(), ext.begin(), ::towlower);
                if (ext != L".vst3") continue;
                if (it->is_directory(error)) {
                    it.disable_recursion_pending();
#if defined(_M_ARM64) || defined(__aarch64__)
                    path /= L"Contents/arm64-win";
#elif defined(_WIN64)
                    path /= L"Contents/x86_64-win";
#else
                    path /= L"Contents/x86-win";
#endif
                    path /= it->path().filename();
                }
                if (fs::is_regular_file(path, error)) {
                    auto resolved = fs::canonical(path, error);
                    if (!error) files.insert(std::move(resolved));
                    else errors.push_back({{"module", utf8(path.wstring())}, {"error", "Cannot resolve installed plugin path"}});
                }
                if (files.size() >= 2048) break;
            }
        }
        for (const auto& file : files) try {
            auto mod = module(file);
            const auto count = mod->factory->countClasses(); check(count >= 0 && count <= 4096, "Invalid VST3 class count");
            for (int32 i = 0; i < count; ++i) {
                PClassInfo cls{}; if (mod->factory->getClassInfo(i, &cls) != kResultOk || std::string(cls.category) != kVstAudioEffectClass) continue;
                Entry entry; entry.file = file; std::copy_n(cls.cid, 16, entry.cid.data()); entry.name = cls.name;
                entry.id = std::to_string(stable_key(utf8(file.wstring()))) + ":" + hex(cls.cid, 16);
                entries.emplace(entry.id, std::move(entry));
            }
        } catch (const std::exception& e) { errors.push_back({{"module", utf8(file.wstring())}, {"error", e.what()}}); }
    }
    std::shared_ptr<Instance> create(const std::string& id, const std::string& state = {}) {
        scan(); auto found = entries.find(id); check(found != entries.end(), "VST3 plugin is not in the installed catalog; check SQRCTL_VST3_PATH");
        auto result = std::make_shared<Instance>(module(found->second.file), sample_rate);
        result->init(found->second, host, state); return result;
    }
  public:
    explicit Plugins(float sr) : sample_rate(sr), com(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED)) {}
    ~Plugins() override { if (SUCCEEDED(com)) CoUninitialize(); }
    Json list() override {
        scan(); Json plugins = Json::array();
        for (const auto& [id, entry] : entries) plugins.push_back({{"id", id}, {"name", entry.name}, {"module", utf8(entry.file.wstring())}});
        return {{"plugins", plugins}, {"errors", errors}};
    }
    Json describe(const std::string& id) override { return create(id)->description(); }
    void service() override {
        // VST controllers may own hidden windows/timers even without an editor.
        MSG message{};
        for (unsigned i = 0; i < 64 && PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE); ++i) {
            TranslateMessage(&message); DispatchMessageW(&message);
        }
    }
    void prepare(PlanSpec& plan, const Document& doc) override {
        std::erase_if(instances, [](const auto& item) { return item.second.expired(); });
        for (auto& plugin : plan.native_plugins) {
            const auto& node = doc.nodes.at(plugin.node);
            const auto id = node.data.at("plugin").get<std::string>();
            const auto state = node.data.value("stateHex", std::string());
            const auto key = std::to_string(plugin.key) + "/" + id + "/" + state;
            auto instance = instances[key].lock();
            if (!instance) { instance = create(id, state); instances[key] = instance; }
            for (const auto& [pid, buffer] : plugin.parameters) {
                (void)buffer;
                const auto& controls = instance->description().at("controls");
                check(std::any_of(controls.begin(), controls.end(), [&](const Json& c) { return c.at("id") == pid; }), "Unknown or read-only VST3 parameter");
            }
            plugin.processor = std::move(instance);
        }
    }
};
}
namespace sqrctl {
std::unique_ptr<NativePlugins> make_native_plugins(float sample_rate) { return std::make_unique<vst3::Plugins>(sample_rate); }
}
