#include "sqrctl/c_api.h"
#include "sqrctl/engine.hpp"
#include <cstring>
#ifdef __EMSCRIPTEN__
#include <emscripten/heap.h>
#endif

namespace {
struct Handle {
    sqrctl::Engine engine;
    sqrctl::Sample decoded;
    std::vector<uint8_t> preview;
    std::string response;
    explicit Handle(sqrctl::EngineConfig config) : engine(config) {}
};
struct ExternalRenderer : sqrctl::Renderer {
    using Renderer::Renderer;
    sqrctl::Assets samples;
    sqrctl::SampleInfo upload;
    std::vector<float> staging;
    uint64_t bytes() const {
        uint64_t sum = 0;
        for (const auto& [id, sample] : samples) sum += sample.info.bytes();
        return sum;
    }
};
void process(sqrctl::Renderer* renderer, float* output, uint32_t channels, uint32_t frames) {
    if (!renderer || channels > sqrctl::max_channels || frames > 8192 || (!output && frames && channels))
        return;
    std::array<float*, sqrctl::max_channels> buffers{};
    for (uint32_t c = 0; c < channels; ++c)
        buffers[c] = output ? output + c * frames : nullptr;
    renderer->process(nullptr, 0, buffers.data(), channels, frames);
}
void process_io(sqrctl::Renderer* renderer, const float* input, uint32_t input_channels, float* output,
                uint32_t channels, uint32_t frames) {
    if (!renderer || input_channels > sqrctl::max_channels || channels > sqrctl::max_channels ||
        frames > 8192 || (!output && frames && channels) || (!input && frames && input_channels))
        return;
    std::array<const float*, sqrctl::max_channels> ins{};
    std::array<float*, sqrctl::max_channels> outs{};
    for (uint32_t c = 0; c < input_channels; ++c)
        ins[c] = input ? input + c * frames : nullptr;
    for (uint32_t c = 0; c < channels; ++c)
        outs[c] = output ? output + c * frames : nullptr;
    renderer->process(ins.data(), input_channels, outs.data(), channels, frames);
}
} // namespace
void sqrctl::attach_osc_output(void* handle, std::unique_ptr<OscOutputHost> host) {
    if (!handle) throw Error("unavailable", "Missing native engine");
    static_cast<Handle*>(handle)->engine.attach_osc_output(std::move(host));
}
extern "C" {
void* sqr_create(float sample_rate, int render, int follower) {
    try {
        return new Handle({sample_rate, render != 0, follower != 0});
    } catch (...) {
        return nullptr;
    }
}
void sqr_destroy(void* engine) {
    delete static_cast<Handle*>(engine);
}
uint32_t sqr_heap_break(void) {
#ifdef __EMSCRIPTEN__
    return uint32_t(*emscripten_get_sbrk_ptr());
#else
    return 0;
#endif
}
const char* sqr_sample_decode(void* engine, const uint8_t* wav, uint32_t bytes) {
    if (!engine || !wav) return nullptr;
    auto& h = *static_cast<Handle*>(engine);
    h.decoded = {};
    try {
        h.decoded = sqrctl::decode_wav({wav, bytes});
        const auto& d = h.decoded.info;
        h.response = sqrctl::Json{{"id", d.id}, {"rate", d.rate}, {"channels", d.channels},
                                  {"frames", d.frames}, {"bytes", d.bytes()},
                                  {"pointer", uintptr_t(h.decoded.pcm->data())}}.dump();
        return h.response.c_str();
    } catch (const std::exception& e) {
        try {
            h.response = sqrctl::Json{{"error", e.what()}}.dump();
            return h.response.c_str();
        } catch (...) { return nullptr; }
    }
}
int sqr_sample_finish(void* engine, int keep) {
    if (!engine) return 0;
    auto& h = *static_cast<Handle*>(engine);
    auto sample = std::move(h.decoded);
    if (!sample.pcm) return 0;
    try {
        if (keep) {
            if (!h.engine.renderer()) sample.pcm.reset();
            h.engine.register_sample(std::move(sample));
        }
        return 1;
    } catch (...) { return 0; }
}
int sqr_sample_release(void* engine, const char* id) {
    try { return engine && id && static_cast<Handle*>(engine)->engine.release_sample(id); }
    catch (...) { return 0; }
}
int sqr_submit(void* engine, const char* session, const char* json) {
    if (!engine || !session || !json)
        return 0;
    static_cast<Handle*>(engine)->engine.submit_text(session, json);
    return 1;
}
const char* sqr_poll(void* engine, const char* session) {
    try {
        if (!engine || !session)
            return nullptr;
        auto& h = *static_cast<Handle*>(engine);
        h.engine.service();
        sqrctl::Json message;
        if (!h.engine.poll(session, message))
            return nullptr;
        h.response = message.dump();
        return h.response.c_str();
    } catch (...) {
        return nullptr;
    }
}
void sqr_process(void* engine, float* output, uint32_t channels, uint32_t frames) {
    if (engine)
        process(static_cast<Handle*>(engine)->engine.renderer(), output, channels, frames);
}
void sqr_process_io(void* engine, const float* input, uint32_t input_channels, float* output,
                    uint32_t channels, uint32_t frames) {
    if (engine)
        process_io(static_cast<Handle*>(engine)->engine.renderer(), input, input_channels, output, channels,
                   frames);
}
int sqr_connect_upstream(void* engine) {
    try {
        if (!engine)
            return 0;
        static_cast<Handle*>(engine)->engine.connect_upstream();
        return 1;
    } catch (...) {
        return 0;
    }
}
const char* sqr_poll_upstream(void* engine) {
    try {
        if (!engine)
            return nullptr;
        auto& h = *static_cast<Handle*>(engine);
        sqrctl::Json message;
        if (!h.engine.poll_upstream(message))
            return nullptr;
        h.response = message.dump();
        return h.response.c_str();
    } catch (...) {
        return nullptr;
    }
}
int sqr_disconnect_upstream(void* engine) {
    try {
        if (!engine)
            return 0;
        static_cast<Handle*>(engine)->engine.disconnect_upstream();
        return 1;
    } catch (...) {
        return 0;
    }
}
int sqr_receive_upstream(void* engine, const char* json) {
    try {
        if (!engine || !json || std::strlen(json) > sqrctl::max_request_bytes)
            return 0;
        auto parsed = sqrctl::Json::parse(json, [](int depth, sqrctl::Json::parse_event_t, sqrctl::Json&) {
            if (depth > 64)
                throw std::runtime_error("JSON nesting exceeded");
            return true;
        });
        static_cast<Handle*>(engine)->engine.receive_upstream(parsed);
        return 1;
    } catch (...) {
        return 0;
    }
}
int sqr_disconnect_session(void* engine, const char* session) {
    try {
        if (!engine || !session)
            return 0;
        static_cast<Handle*>(engine)->engine.disconnect(session);
        return 1;
    } catch (...) {
        return 0;
    }
}
const uint8_t* sqr_export_plan(void* engine) {
    try {
        if (!engine)
            return nullptr;
        return static_cast<Handle*>(engine)->engine.plan_bytes().data();
    } catch (...) {
        return nullptr;
    }
}
uint32_t sqr_plan_size(void* engine) {
    try {
        if (!engine)
            return 0;
        return uint32_t(static_cast<Handle*>(engine)->engine.plan_bytes().size());
    } catch (...) {
        return 0;
    }
}
const char* sqr_preview_plan(void* engine, const char* json) {
    if (!engine) return nullptr;
    auto& h = *static_cast<Handle*>(engine);
    std::vector<uint8_t>().swap(h.preview);
    if (!json) return nullptr;
    try {
        const auto request = sqrctl::Json::parse(json);
        h.preview = h.engine.preview_plan(std::stoull(request.at("revision").get<std::string>()),
                                          request.at("operations"));
        h.response = sqrctl::Json{{"pointer", uintptr_t(h.preview.data())}, {"bytes", h.preview.size()}}.dump();
        return h.response.c_str();
    } catch (const std::exception& e) {
        try {
            h.response = sqrctl::Json{{"error", e.what()}}.dump();
            return h.response.c_str();
        } catch (...) { return nullptr; }
    }
}
void* sqr_render_create(int output) {
    try {
        return new ExternalRenderer(output != 0);
    } catch (...) {
        return nullptr;
    }
}
void sqr_render_destroy(void* renderer) {
    delete static_cast<ExternalRenderer*>(renderer);
}
float* sqr_render_sample_reserve(void* renderer, const char* id, uint32_t rate, uint32_t channels, uint32_t frames) {
    if (!renderer || !id) return nullptr;
    auto& r = *static_cast<ExternalRenderer*>(renderer);
    try {
        sqrctl::SampleInfo info{id, rate, channels, frames};
        if (!info.valid() || !r.staging.empty() || r.samples.contains(id) ||
            r.samples.size() >= sqrctl::max_samples || info.bytes() + r.bytes() > sqrctl::sample_budget)
            return nullptr;
        r.upload = std::move(info);
        r.staging.resize(size_t(channels) * frames);
        return r.staging.data();
    } catch (...) { return nullptr; }
}
int sqr_render_sample_finish(void* renderer, int keep) {
    if (!renderer) return 0;
    auto& r = *static_cast<ExternalRenderer*>(renderer);
    if (r.staging.empty()) return 0;
    std::vector<float> pcm;
    pcm.swap(r.staging);
    if (!keep) return 1;
    try {
        auto sample = sqrctl::make_sample(r.upload.rate, r.upload.channels, std::move(pcm));
        if (sample.info != r.upload) return 0;
        return r.samples.emplace(r.upload.id, std::move(sample)).second;
    } catch (...) { return 0; }
}
int sqr_render_sample_release(void* renderer, const char* id) {
    if (!renderer || !id) return 0;
    try {
        auto& r = *static_cast<ExternalRenderer*>(renderer);
        r.collect();
        auto it = r.samples.find(id);
        if (it == r.samples.end() || it->second.pcm.use_count() > 1) return 0;
        r.samples.erase(it);
        return 1;
    } catch (...) { return 0; }
}
const uint8_t* sqr_export_sequences(void* engine) {
    return engine ? static_cast<Handle*>(engine)->engine.sequence_bytes().data() : nullptr;
}
uint32_t sqr_sequences_size(void* engine) {
    return engine ? uint32_t(static_cast<Handle*>(engine)->engine.sequence_bytes().size()) : 0;
}
int sqr_render_sequences(void* renderer, const uint8_t* bytes, uint32_t count, uint64_t barrier) {
    try {
        if (!renderer || !bytes || count > 4 * 1024 * 1024) return 0;
        auto spec = sqrctl::decode_plan({bytes, count});
        sqrctl::validate_sequences(spec.sequences);
        auto update = std::make_unique<sqrctl::SequenceUpdate>();
        update->revision = spec.revision;
        update->barrier = barrier;
        update->sequences = std::move(spec.sequences);
        static_cast<ExternalRenderer*>(renderer)->submit_sequences(std::move(update));
        return 1;
    } catch (...) { return 0; }
}
int sqr_render_install(void* renderer, const uint8_t* bytes, uint32_t count) {
    try {
        if (!renderer || !bytes)
            return 0;
        auto spec = sqrctl::decode_plan({bytes, count});
        auto& r = *static_cast<ExternalRenderer*>(renderer);
        for (auto& sample : spec.samples) {
            if (sample.info.id.empty()) continue;
            auto it = r.samples.find(sample.info.id);
            if (it == r.samples.end() || it->second.info != sample.info) return 0;
            sample.pcm = it->second.pcm;
        }
        r.submit(std::make_unique<sqrctl::PreparedPlan>(std::move(spec)));
        return 1;
    } catch (...) {
        return 0;
    }
}
void sqr_render_process(void* renderer, float* output, uint32_t channels, uint32_t frames) {
    process(static_cast<ExternalRenderer*>(renderer), output, channels, frames);
}
void sqr_render_process_io(void* renderer, const float* input, uint32_t input_channels, float* output,
                           uint32_t channels, uint32_t frames) {
    if (!renderer || input_channels > 32 || channels > 32 || frames > 8192 ||
        (!output && frames && channels) || (!input && frames && input_channels))
        return;
    std::array<const float*, 32> ins{};
    std::array<float*, 32> outs{};
    for (uint32_t c = 0; c < input_channels; ++c)
        ins[c] = input ? input + c * frames : nullptr;
    for (uint32_t c = 0; c < channels; ++c)
        outs[c] = output ? output + c * frames : nullptr;
    static_cast<ExternalRenderer*>(renderer)->process(ins.data(), input_channels, outs.data(), channels,
                                                      frames);
}
int sqr_render_event(void* renderer, uint32_t kind, uint64_t frame, uint64_t source, uint64_t key,
                     float value, uint32_t data, uint64_t revision, uint64_t barrier, uint64_t origin) {
    if (!renderer || kind > uint32_t(sqrctl::EventKind::control_midi))
        return 0;
    auto* r = static_cast<ExternalRenderer*>(renderer);
    if (kind == uint32_t(sqrctl::EventKind::panic)) {
        r->panic();
        return 1;
    }
    sqrctl::Event e;
    e.kind = sqrctl::EventKind(kind);
    e.frame = frame;
    e.source = source;
    e.origin = origin;
    e.key = key;
    e.value = value;
    e.data = data;
    e.revision = revision;
    e.barrier = barrier;
    return r->enqueue(e);
}
void sqr_render_collect(void* renderer) {
    if (renderer)
        static_cast<ExternalRenderer*>(renderer)->collect();
}
const char* sqr_render_status(void* renderer) {
    static thread_local std::string response;
    try {
        if (!renderer) return nullptr;
        const auto* r = static_cast<ExternalRenderer*>(renderer);
        response = sqrctl::Json{{"frame", std::to_string(r->frame())},
                               {"sampleBytes", r->bytes()}, {"sampleCount", r->samples.size()},
                               {"sampleBudget", sqrctl::sample_budget},
                               {"beat", r->beat()}, {"tempo", r->tempo()}, {"playing", r->playing()},
                               {"activeRevision", std::to_string(r->active_revision())},
                               {"droppedEvents", r->dropped_events()}}.dump();
        return response.c_str();
    } catch (...) { return nullptr; }
}
const char* sqr_render_monitor(void* renderer, const char* session, const char* json) {
    static thread_local std::string response;
    try {
        if (!renderer || !session || !json || std::strlen(json) > 65536) return nullptr;
        response = sqrctl::monitor_read(static_cast<ExternalRenderer*>(renderer), sqrctl::Json::parse(json), session).dump();
        return response.c_str();
    } catch (...) { return nullptr; }
}
uint32_t sqr_render_midi_output(void* renderer, uint32_t* records, uint32_t capacity) {
    if (!renderer || !records || capacity > sqrctl::max_events)
        return 0;
    sqrctl::Event event;
    uint32_t count = 0;
    while (count < capacity && static_cast<ExternalRenderer*>(renderer)->poll_midi(event)) {
        auto* out = records + count++ * 5;
        out[0] = uint32_t(event.source);
        out[1] = uint32_t(event.source >> 32);
        out[2] = uint32_t(event.frame);
        out[3] = uint32_t(event.frame >> 32);
        out[4] = event.data;
    }
    return count;
}
int sqr_render_midi_panic(void* renderer) {
    return renderer && static_cast<ExternalRenderer*>(renderer)->poll_output_panic();
}
void sqr_receive_midi_output(void* engine, uint64_t source, uint64_t frame, uint32_t data, int panic) {
    if (!engine)
        return;
    try {
        auto& target = static_cast<Handle*>(engine)->engine;
        if (panic)
            target.midi_output_panic();
        else
            target.midi_output(source, frame, data);
    } catch (...) {
    }
}
uint32_t sqr_render_performance(void* renderer, uint8_t* records, uint32_t capacity) {
    if (!renderer || !records || capacity > 128)
        return 0;
    auto* r = static_cast<ExternalRenderer*>(renderer);
    sqrctl::PerformanceEvent e;
    uint32_t count = 0;
    while (count < capacity && r->poll_performance(e)) {
        auto* out = records + count++ * 56;
        uint32_t kind = uint32_t(e.kind), loop = e.loop;
        std::memcpy(out, &kind, 4);
        std::memcpy(out + 4, &e.mode, 4);
        std::memcpy(out + 8, &e.source, 8);
        std::memcpy(out + 16, &e.pattern, 8);
        std::memcpy(out + 24, &e.frame, 8);
        std::memcpy(out + 32, &e.beat, 8);
        std::memcpy(out + 40, &e.start, 8);
        std::memcpy(out + 48, &loop, 4);
        std::memcpy(out + 52, &e.data, 4);
    }
    return count;
}
int sqr_render_performance_overflow(void* renderer) {
    return renderer && static_cast<ExternalRenderer*>(renderer)->poll_performance_overflow();
}
void sqr_receive_performance(void* engine, const uint8_t* records, uint32_t count, int overflow) {
    if (!engine || count > 128 || (count && !records))
        return;
    try {
        auto& target = static_cast<Handle*>(engine)->engine;
        for (uint32_t i = 0; i < count; ++i) {
            const auto* in = records + i * 56;
            sqrctl::PerformanceEvent e;
            uint32_t kind, loop;
            std::memcpy(&kind, in, 4);
            std::memcpy(&e.mode, in + 4, 4);
            std::memcpy(&e.source, in + 8, 8);
            std::memcpy(&e.pattern, in + 16, 8);
            std::memcpy(&e.frame, in + 24, 8);
            std::memcpy(&e.beat, in + 32, 8);
            std::memcpy(&e.start, in + 40, 8);
            std::memcpy(&loop, in + 48, 4);
            std::memcpy(&e.data, in + 52, 4);
            e.kind = sqrctl::PerformanceKind(kind);
            e.loop = loop != 0;
            target.performance_output(e);
        }
        if (overflow)
            target.performance_output({sqrctl::PerformanceKind::overflow});
    } catch (...) {
    }
}
}
