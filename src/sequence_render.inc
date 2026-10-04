void Renderer::performance(PerformanceKind kind, uint64_t source, const ClipPlayer* player) noexcept {
    PerformanceEvent event{kind,
                           player ? player->mode : 0,
                           source,
                           player ? player->pattern : 0,
                           render_frame_,
                           beat_,
                           player ? player->start : 0,
                           player ? player->loop : true};
    if (!performance_->push(event))
        performance_overflow_.store(true, std::memory_order_release);
}
void Renderer::reset_players(bool interrupted, bool preserve_live) noexcept {
    if (recording_) {
        if (interrupted)
            performance(PerformanceKind::overflow);
        performance(PerformanceKind::record_end, record_source_);
        recording_ = false;
    }
    if (active_) {
        for (auto& state : active_->midi_processors) state.inhibited = interrupted;
        for (auto& state : active_->sequences) {
            const auto player = state.player;
            state = {};
            if (preserve_live) state.player = player;
        }
        for (auto& lane : active_->automation)
            if (!preserve_live) lane.player = {};
    }
    if (!preserve_live) performance(PerformanceKind::reset);
}
void Renderer::sequence_event(const Sequence& sequence, SequenceRuntime& state,
                              const SequenceEvent& note) noexcept {
    if ((note.data & 0xf0) == 0x90) {
        if (state.held_count == state.held.size()) {
            ++dropped_;
            return;
        }
        state.held[state.held_count++] = {note.note_key, note.data};
    } else {
        auto found = std::find_if(state.held.begin(), state.held.begin() + state.held_count,
                                  [&](const auto& n) { return n.key == note.note_key; });
        if (found == state.held.begin() + state.held_count)
            return;
        *found = state.held[--state.held_count];
    }
    Event event;
    event.source = sequence.source;
    event.key = note.note_key;
    event.data = note.data;
    event.frame = render_frame_;
    midi(event);
}
void Renderer::release_sequence(uint64_t source, SequenceRuntime& state) noexcept {
    for (uint32_t i = 0; i < state.held_count; ++i) {
        Event off;
        off.source = source;
        off.key = state.held[i].key;
        off.frame = render_frame_;
        off.data = (state.held[i].data & 0x7f0f) | 0x80;
        midi(off);
    }
    state.held_count = 0;
}
void Renderer::clip_players(uint32_t& count) noexcept {
    auto boundary = [&](double position) {
        if (std::isfinite(position) && position > beat_ + 1e-10) {
            const double frames = (position - beat_) * 60 * active_->spec.sample_rate / tempo_;
            count =
                std::min(count, uint32_t(std::clamp(std::ceil(frames - 1e-7), 1.0, double(render_quantum))));
        }
    };
    auto update = [&](uint64_t source, ClipPlayer& player, const auto& patterns, auto release,
                      uint32_t end_mode) {
        if (player.pending && player.pending_beat <= beat_ + 1e-10) {
            release();
            player.mode = player.pending_mode;
            player.pattern = player.pending_pattern;
            // The boundary can fall between samples. Anchor both playback and
            // the recorded clip to the sample that actually starts the pattern.
            player.start = beat_;
            player.loop = player.pending_loop;
            player.pending = false;
            performance(PerformanceKind::applied, source, &player);
        }
        if (player.pending)
            boundary(player.pending_beat);
        if (player.mode == 1 && !player.loop) {
            const auto pattern = std::find_if(patterns.begin(), patterns.end(),
                                              [&](const auto& p) { return p.key == player.pattern; });
            if (pattern != patterns.end()) {
                const double end = player.start + pattern->length;
                if (end <= beat_ + 1e-10) {
                    release();
                    player.mode = end_mode;
                    player.pattern = 0;
                    performance(PerformanceKind::applied, source, &player);
                } else
                    boundary(end);
            }
        }
    };
    for (size_t i = 0; i < active_->sequences.size(); ++i) {
        auto& state = active_->sequences[i];
        const auto& spec = active_->spec.sequences[i];
        update(
            spec.source, state.player, spec.patterns,
            [&] {
                release_sequence(spec.source, state);
                state.initialized = false;
            },
            2);
    }
    for (size_t i = 0; i < active_->automation.size(); ++i) {
        auto& state = active_->automation[i];
        const auto& spec = active_->spec.automation[i];
        update(spec.key, state.player, spec.patterns, [] {}, 0);
    }
}
