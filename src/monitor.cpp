#include "sqrctl/monitor.hpp"
#include <algorithm>
#include <cmath>
#include <set>
#include <stdexcept>

namespace sqrctl {
void Monitor::prepare(const PlanSpec& plan) {
    if (plan.probes.size() > max_probes)
        throw std::runtime_error("Too many connection probes");
    std::map<std::string, ProbeSpec> catalog;
    size_t routes = 0;
    for (const auto& probe : plan.probes) {
        if (probe.id.empty() || probe.id.size() > 256 || !probe.key || probe.instrument < -1 ||
            probe.instrument >= int32_t(plan.instruments.size()) || probe.channels.size() > max_channels ||
            (probe.midi && !probe.channels.empty()))
            throw std::runtime_error("Invalid connection probe");
        const auto& program = probe.instrument < 0 ? plan.root : plan.instruments[probe.instrument].program;
        for (auto channel : probe.channels)
            if (channel >= program.ops.size())
                throw std::runtime_error("Invalid probe buffer");
        routes += probe.routes.size();
        if (routes > 8192)
            throw std::runtime_error("Too many probe routes");
        for (const auto& route : probe.routes) {
            if (route.steps.size() > 32)
                throw std::runtime_error("Invalid probe route");
            for (const auto& step : route.steps)
                if (step.channel < -1 || step.channel > 15 || step.low < 0 || step.high > 127 ||
                    step.low > step.high || step.transpose < -127 || step.transpose > 127)
                    throw std::runtime_error("Invalid probe MIDI filter");
        }
        if (!catalog.emplace(probe.id, probe).second)
            throw std::runtime_error("Duplicate probe ID");
    }
    catalog_ = std::move(catalog);
    sample_rate_ = plan.sample_rate;
}
MonitorResult Monitor::read(const std::string& session, const std::vector<std::string>& edges,
                            const std::string& scope, uint64_t frame) {
    if (session.size() > 128 || edges.size() > monitor_edges)
        throw std::runtime_error("Monitor supports up to 256 connections per session");
    const auto now = std::chrono::steady_clock::now();
    std::erase_if(watches_,
                  [&](const auto& item) { return now - item.second.time > std::chrono::seconds(2); });
    if (!watches_.contains(session) && watches_.size() >= 8)
        throw std::runtime_error("Monitor session capacity exceeded");
    watches_[session] = {edges, scope, now};
    Config next;
    std::set<uint64_t> keys, scopes;
    auto include = [&](const std::string& id, bool waveform) {
        auto found = catalog_.find(id);
        if (found == catalog_.end())
            return;
        const auto& p = found->second;
        if (keys.size() < monitor_edges && keys.insert(p.key).second)
            next.keys[next.count++] = p.key;
        if (waveform && (p.midi || !p.channels.empty()) && scopes.size() < monitor_scopes && scopes.insert(p.key).second)
            next.scopes[scopes.size() - 1] = p.key;
    };
    // Reserve scopes first, then activity. Multiple browser sessions share capture.
    for (const auto& [id, watch] : watches_)
        include(watch.scope, true);
    for (const auto& [id, watch] : watches_)
        for (const auto& edge : watch.ids)
            include(edge, false);
    if (!(next == sent_) && requests_.push(next))
        sent_ = next;
    until_.store(frame + uint64_t(sample_rate_ * 2), std::memory_order_release);
    while (frames_.pop(latest_)) {
    }
    MonitorResult result;
    result.frame = latest_.frame;
    for (const auto& id : edges) {
        auto found = catalog_.find(id);
        if (found == catalog_.end()) {
            ProbeSpec p;
            p.id = id;
            result.edges.push_back({p, {}, false});
            continue;
        }
        const auto& p = found->second;
        MonitorResult::Edge edge{p, {}, false};
        for (uint32_t i = 0; i < latest_.count; ++i)
            if (latest_.meters[i].key == p.key) {
                edge.reading = latest_.meters[i];
                edge.ready = true;
                break;
            }
        result.limited |= !keys.contains(p.key);
        result.edges.push_back(std::move(edge));
    }
    if (auto found = catalog_.find(scope); found != catalog_.end()) {
        result.limited |= !scopes.contains(found->second.key) && (found->second.midi || !found->second.channels.empty());
        for (const auto& s : latest_.scopes)
            if (s.key == found->second.key)
                result.scope = &s;
    }
    return result;
}
void Monitor::bind(const PlanSpec& plan) noexcept {
    bound_ = &plan;
    count_ = 0;
    elapsed_ = 0;
    ++generation_;
    capture_samples_ = std::min(uint32_t(monitor_samples), uint32_t(std::ceil(plan.sample_rate * .15)));
    for (uint32_t i = 0; i < config_.count; ++i)
        for (const auto& probe : plan.probes)
            if (probe.key == config_.keys[i]) {
                meters_[count_] = {};
                meters_[count_].probe = &probe;
                meters_[count_].reading.key = probe.key;
                meters_[count_].reading.channels = uint32_t(probe.channels.size());
                ++count_;
                break;
            }
    for (size_t i = 0; i < monitor_scopes; ++i) {
        // Ring contents are overwritten before count exposes them. Avoid a large
        // aggregate temporary and unnecessary clearing on the audio callback.
        scopes_[i].voice = scopes_[i].total = 0;
        scopes_[i].cursor = scopes_[i].count = scopes_[i].channels = 0;
        scopes_[i].midi = false;
        scopes_[i].key = config_.scopes[i];
        for (const auto& p : plan.probes)
            if (p.key == scopes_[i].key) {
                scopes_[i].channels = std::min(2u, uint32_t(p.channels.size()));
                scopes_[i].midi = p.midi;
            }
    }
}
void Monitor::begin(const PlanSpec& plan, uint64_t frame) noexcept {
    bool changed = false;
    while (requests_.pop(config_))
        changed = true;
    const bool running = frame < until_.load(std::memory_order_acquire);
    if (running && (!running_ || changed || bound_ != &plan))
        bind(plan);
    running_ = running;
    if (!running_)
        return;
    for (uint32_t i = 0; i < count_; ++i)
        meters_[i].voice = 0;
    for (auto& s : scopes_) {
        s.voice = 0;
        for (auto& channel : s.block)
            channel.fill(0);
    }
}
void Monitor::capture(int32_t instrument, const std::vector<float*>& buffers, uint32_t frames,
                      uint64_t voice) noexcept {
    if (!running_)
        return;
    for (uint32_t i = 0; i < count_; ++i) {
        auto& meter = meters_[i];
        const auto& p = *meter.probe;
        if (p.midi || p.instrument != instrument || p.channels.empty())
            continue;
        for (size_t channel = 0; channel < p.channels.size(); ++channel) {
            const auto c = p.channels[channel];
            // Full-rate peaks catch narrow gates and transients too.
            for (uint32_t j = 0; j < frames; ++j) {
                const auto v = std::isfinite(buffers[c][j]) ? buffers[c][j] : 0.f;
                meter.reading.peak = std::max(meter.reading.peak, std::abs(v));
                meter.squares += double(v) * v;
                ++meter.samples;
                if (channel < 2) {
                    meter.reading.peaks[channel] = std::max(meter.reading.peaks[channel], std::abs(v));
                    meter.channel_squares[channel] += double(v) * v;
                    ++meter.channel_samples[channel];
                }
                if (std::abs(v) >= 1.f) ++meter.reading.clips;
            }
        }
        if (voice >= meter.voice) {
            meter.voice = voice;
            meter.reading.value = buffers[p.channels.front()][frames - 1];
        }
        for (auto& s : scopes_)
            if (s.key == p.key && voice >= s.voice) {
                s.voice = voice;
                s.channels = std::min(2u, uint32_t(p.channels.size()));
                for (uint32_t c = 0; c < s.channels; ++c)
                    std::copy_n(buffers[p.channels[c]], frames, s.block[c].data());
            }
    }
}
void Monitor::midi(const Event& event, uint64_t frame) noexcept {
    if (!running_)
        return;
    for (uint32_t i = 0; i < count_; ++i) {
        auto& meter = meters_[i];
        if (!meter.probe->midi)
            continue;
        for (const auto& route : meter.probe->routes)
            if (route.source == event.source) {
                const uint32_t status = event.data & 0xf0, channel = event.data & 15;
                int note = (event.data >> 8) & 127;
                bool accepted = true;
                for (const auto& step : route.steps) {
                    if (step.channel >= 0 && uint32_t(step.channel) != channel) {
                        accepted = false;
                        break;
                    }
                    if (status == 0x80 || status == 0x90 || status == 0xa0) {
                        if (note < step.low || note > step.high) {
                            accepted = false;
                            break;
                        }
                        note += step.transpose;
                        if (note < 0 || note > 127) {
                            accepted = false;
                            break;
                        }
                    }
                }
                if (accepted) {
                    ++meter.reading.events;
                    meter.reading.message = (event.data & ~0x7f00u) | (uint32_t(note) << 8);
                    for (auto& s : scopes_)
                        if (s.key == meter.probe->key && s.midi) {
                            s.events[s.total++ % monitor_midi_events] = {frame, event.source, event.origin, meter.reading.message};
                        }
                }
            }
    }
}
void Monitor::silence(uint64_t source, uint64_t origin, uint64_t frame) noexcept {
    if (!running_) return;
    for (uint32_t i = 0; i < count_; ++i) {
        const auto& p = *meters_[i].probe;
        if (!p.midi || (source && std::none_of(p.routes.begin(), p.routes.end(),
                [&](const auto& route) { return route.source == source; }))) continue;
        for (auto& s : scopes_)
            if (s.key == p.key && s.midi)
                s.events[s.total++ % monitor_midi_events] = {frame, source, origin, 0};
    }
}
void Monitor::end(const PlanSpec& plan, uint32_t frames, uint64_t frame) noexcept {
    if (!running_)
        return;
    for (auto& s : scopes_)
        if (s.key && !s.midi) {
            for (uint32_t j = 0; j < frames; ++j) {
                for (uint32_t c = 0; c < s.channels; ++c) {
                    const float value = s.block[c][j];
                    s.ring[c][s.cursor] = std::isfinite(value) ? value : 0;
                }
                s.cursor = (s.cursor + 1) % capture_samples_;
                s.count = std::min(capture_samples_, s.count + 1);
            }
        }
    elapsed_ += frames;
    if (elapsed_ < plan.sample_rate / 20 || !frames_.free())
        return;
    publication_.frame = frame;
    publication_.revision = plan.revision;
    publication_.count = count_;
    for (uint32_t i = 0; i < count_; ++i) {
        auto& m = meters_[i];
        m.reading.rms = m.samples ? float(std::sqrt(m.squares / m.samples)) : 0;
        for (size_t c = 0; c < 2; ++c)
            m.reading.rms_channels[c] = m.channel_samples[c] ? float(std::sqrt(m.channel_squares[c] / m.channel_samples[c])) : 0;
        publication_.meters[i] = m.reading;
        m.reading.peak *= .65f;
        for (auto& peak : m.reading.peaks) peak *= .65f;
        m.channel_squares.fill(0);
        m.channel_samples.fill(0);
        m.reading.rms = m.reading.value = 0;
        m.samples = 0;
        m.squares = 0;
    }
    for (size_t i = 0; i < monitor_scopes; ++i) {
        const auto& s = scopes_[i];
        auto& out = publication_.scopes[i];
        out.key = s.key;
        out.count = s.count;
        out.channels = s.channels;
        out.sample_rate = plan.sample_rate;
        out.midi = s.midi;
        out.generation = generation_;
        out.total = s.total;
        out.event_count = uint32_t(std::min(s.total, uint64_t(monitor_midi_events)));
        for (uint32_t j = 0; j < out.event_count; ++j)
            out.events[j] = s.events[(s.total - out.event_count + j) % monitor_midi_events];
        for (uint32_t c = 0; c < s.channels; ++c)
            for (uint32_t j = 0; j < s.count; ++j)
                out.samples[c][j] = s.ring[c][(s.cursor + capture_samples_ - s.count + j) % capture_samples_];
    }
    frames_.push(publication_);
    elapsed_ = 0;
}
} // namespace sqrctl
