#include "sqrctl/render.hpp"
#include <cmath>

namespace sqrctl {
void Renderer::enable_osc_output() {
    if (!osc_)
        osc_ = std::make_unique<OscQueues>();
}
bool Renderer::poll_osc_output(OscOutputEvent& event, bool triggered) noexcept {
    return osc_ && (triggered ? osc_->triggers.pop(event) : osc_->values.pop(event));
}
uint64_t Renderer::osc_output_dropped() const noexcept {
    return osc_ ? osc_->dropped.load(std::memory_order_relaxed) : 0;
}
void Renderer::capture_osc(uint32_t frames) noexcept {
    for (size_t i = 0; i < active_->spec.osc_outputs.size(); ++i) {
        const auto& spec = active_->spec.osc_outputs[i];
        auto& state = active_->osc_outputs[i];
        for (uint32_t sample = 0; sample < frames; ++sample) {
            const auto frame = render_frame_ + sample;
            bool send = false;
            if (spec.triggered) {
                const float trigger = active_->buffers[spec.trigger][sample];
                const bool high = std::isfinite(trigger) && trigger > 0;
                send = high && !state.high;
                state.high = high;
            } else if (frame >= state.next_frame) {
                send = true;
                state.next_frame = frame + spec.interval;
            }
            if (!send)
                continue;
            OscOutputEvent event;
            event.key = spec.key;
            event.frame = frame;
            event.count = uint32_t(spec.values.size());
            bool finite = true;
            for (uint32_t channel = 0; channel < event.count; ++channel) {
                event.values[channel] = active_->buffers[spec.values[channel]][sample];
                finite &= std::isfinite(event.values[channel]);
            }
            if (!finite || !(spec.triggered ? osc_->triggers.push(event) : osc_->values.push(event)))
                osc_->dropped.fetch_add(1, std::memory_order_relaxed);
        }
    }
}
} // namespace sqrctl
