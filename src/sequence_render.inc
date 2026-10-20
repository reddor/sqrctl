void Renderer::activate_sequences() noexcept {
    if (!active_ || retired_sequences_.load(std::memory_order_acquire)) return;
    auto* update = pending_sequences_.exchange(nullptr, std::memory_order_acq_rel);
    if (!update) return;
    if (update->barrier > graph_revision_) {
        // A graph may still be waiting for its retired predecessor to be
        // collected. Retain this snapshot unless a newer one arrived meanwhile.
        SequenceUpdate* empty = nullptr;
        if (!pending_sequences_.compare_exchange_strong(empty, update, std::memory_order_acq_rel))
            retired_sequences_.store(update, std::memory_order_release);
        return;
    }
    // Updates are complete sequence snapshots for one graph incarnation. A
    // superseding graph already contains them; never apply stale data to it.
    const bool compatible = update->barrier == graph_revision_ && update->revision > sequence_revision_ &&
        update->sequences.size() == active_->spec.sequences.size() &&
        std::equal(update->sequences.begin(), update->sequences.end(), active_->spec.sequences.begin(),
                   [](const auto& a, const auto& b) { return a.source == b.source; });
    if (compatible) {
        for (size_t i = 0; i < update->sequences.size(); ++i) {
            auto& before = active_->spec.sequences[i];
            auto& after = update->sequences[i];
            auto& state = active_->sequences[i];
            auto& player = state.player;
            const auto pattern = [](const Sequence& s, uint64_t key) -> const NotePattern* {
                const auto p = std::find_if(s.patterns.begin(), s.patterns.end(),
                                            [&](const auto& p) { return p.key == key; });
                return p == s.patterns.end() ? nullptr : &*p;
            };
            const auto* old_pattern = pattern(before, player.pattern);
            const auto* new_pattern = pattern(after, player.pattern);
            const bool unchanged = before == after || player.mode == 2 ||
                (player.mode == 1 && old_pattern && new_pattern && *old_pattern == *new_pattern) ||
                (player.mode == 0 && before.length == after.length && before.loop == after.loop && before.events == after.events);
            if (!unchanged) {
                const auto& old_events = player.mode == 1 && old_pattern ? old_pattern->events : before.events;
                const auto& new_events = player.mode == 1 && new_pattern ? new_pattern->events : after.events;
                const double length = player.mode == 1 && new_pattern ? new_pattern->length : after.length;
                const double elapsed = std::max(0.0, beat_ - (player.mode == 1 ? player.start : 0));
                const bool loop = player.mode == 1 ? player.loop : after.loop;
                const double local = loop ? std::fmod(elapsed, length) : elapsed;
                const auto event = [](const auto& events, uint64_t key, uint32_t kind) -> const SequenceEvent* {
                    const auto e = std::find_if(events.begin(), events.end(),
                        [&](const auto& e) { return e.note_key == key && (e.data & 0xf0) == kind; });
                    return e == events.end() ? nullptr : &*e;
                };
                for (uint32_t j = 0; j < state.held_count;) {
                    const auto held = state.held[j];
                    const auto* old_on = event(old_events, held.key, 0x90);
                    const auto* on = event(new_events, held.key, 0x90);
                    const auto* off = event(new_events, held.key, 0x80);
                    // Moving another note or changing velocity must not cut an
                    // unchanged sustained note. Its new note-off remains scheduled.
                    if ((player.mode != 1 || new_pattern) && old_on && on && off &&
                        old_on->beat == on->beat && (on->data & 0x7fff) == (held.data & 0x7fff) &&
                        on->beat <= local && off->beat > local + 1e-10) {
                        ++j;
                    } else {
                        sequence_event(before, state, {0, held.key, (held.data & 0x7f0f) | 0x80});
                    }
                }
                state.initialized = false;
            }
            if (player.mode == 1 && !new_pattern) {
                player.mode = 2; player.pattern = 0;
                performance(PerformanceKind::applied, after.source, &player);
            }
            if (player.pending && player.pending_mode == 1 && !pattern(after, player.pending_pattern)) {
                player.pending_mode = 2; player.pending_pattern = 0;
                if (std::isfinite(player.pending_beat)) {
                    ClipPlayer queued;
                    queued.mode = 2; queued.start = player.pending_beat; queued.loop = player.pending_loop;
                    performance(PerformanceKind::queued, after.source, &queued);
                }
            }
            std::swap(before, after);
        }
        sequence_revision_ = update->revision;
        active_->spec.revision = std::max(active_->spec.revision, update->revision);
        revision_.store(std::max(revision_.load(std::memory_order_relaxed), update->revision), std::memory_order_release);
    }
    // Vector storage is reclaimed by collect() on the control side.
    retired_sequences_.store(update, std::memory_order_release);
}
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
    if (recording_ || record_pending_) {
        if (interrupted && recording_)
            performance(PerformanceKind::overflow);
        if (record_pending_) performance(PerformanceKind::record_start, record_source_);
        performance(PerformanceKind::record_end, record_source_);
        recording_ = record_pending_ = false;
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
void Renderer::recording_boundary(uint32_t& count) noexcept {
    if (!record_pending_ || !active_ || !playing_) return;
    if (record_beat_ > beat_ + 1e-10) {
        const double frames = (record_beat_ - beat_) * 60 * active_->spec.sample_rate / tempo_;
        count = std::min(count, uint32_t(std::clamp(std::ceil(frames - 1e-7), 1.0, double(render_quantum))));
        return;
    }
    record_pending_ = false;
    recording_ = true;
    performance(PerformanceKind::record_start, record_source_);
    if (record_source_ && record_action_) {
        Event lane;
        lane.kind = EventKind::clip;
        lane.source = record_source_; lane.key = record_pattern_; lane.data = record_action_;
        dispatch(lane);
        lane.kind = EventKind::clip_commit; // Apply the lane at this same sample.
        dispatch(lane);
    } else if (!record_source_) {
        for (size_t i = 0; i < active_->sequences.size(); ++i)
            if (active_->sequences[i].player.mode)
                performance(PerformanceKind::applied, active_->spec.sequences[i].source, &active_->sequences[i].player);
        for (size_t i = 0; i < active_->automation.size(); ++i)
            if (active_->automation[i].player.mode)
                performance(PerformanceKind::applied, active_->spec.automation[i].key, &active_->automation[i].player);
    }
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
