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
            const auto* old_pattern = playing_pattern(before, player.pattern);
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
        replay_source_ = 0;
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
void Renderer::render_wave(uint32_t index, float* left, float* right, uint32_t frames) noexcept {
    std::fill_n(left, frames, 0.f);
    std::fill_n(right, frames, 0.f);
    const auto& lane = active_->spec.waves[index];
    const auto& player = active_->waves[index];
    if (!playing_ || player.mode == 2) return;
    const double step = double(tempo_) / (60 * active_->spec.sample_rate);
    const double block_end = beat_ + frames * step;
    constexpr double epsilon = 1e-10;
    // Reconstruct source phase from transport time, including after seek and plan changes.
    const auto play = [&](const ClipPlacement& clip) {
        const auto p = std::find_if(lane.patterns.begin(), lane.patterns.end(),
                                    [&](const auto& pattern) { return pattern.key == clip.pattern; });
        if (p == lane.patterns.end() || p->sample == UINT32_MAX) return;
        const auto& sample = active_->spec.samples[p->sample];
        const auto& pcm = *sample.pcm;
        const auto width = sample.info.channels;
        const double duration = clip.loop ? clip.length : std::min(clip.length, p->length - clip.offset);
        // Up to 1 ms at an exposed cut. Sub-frame fades would erase a short hit.
        const double fade = std::min(std::min(duration, p->length) * .1, tempo_ / 60000.0);
        const bool cut_in = p->start > 0 || clip.offset > epsilon;
        const bool cut_out = p->end < sample.info.frames || (std::isfinite(duration) &&
            std::abs(std::remainder(duration + clip.offset, p->length)) > epsilon);
        const WaveSpan span{p->start, p->end, p->length, clip.offset, duration, fade, clip.loop, cut_in, cut_out};
        for (uint32_t j = 0; j < frames; ++j) {
            const double elapsed = beat_ + j * step - clip.beat;
            if (elapsed < -epsilon) continue;
            if (elapsed + epsilon >= duration) break;
            span.read(pcm.data(), width, elapsed, step, left[j], right[j]);
        }
    };
    if (player.mode == 1) {
        play({player.pattern, player.start, INFINITY, 0, player.loop});
        return;
    }
    auto clip = std::upper_bound(lane.clips.begin(), lane.clips.end(), beat_ + epsilon,
                                 [](double beat, const auto& c) { return beat < c.beat + c.length; });
    for (; clip != lane.clips.end() && clip->beat < block_end; ++clip) play(*clip);
}
void Renderer::reset_players(bool interrupted, bool preserve_live) noexcept {
    finish_recording(0, interrupted);
    midi_take_->recent_count = 0;
    if (active_) {
        for (auto& state : active_->midi_processors) state.inhibited = interrupted;
        for (auto& state : active_->sequences) {
            const auto player = state.player;
            state = {};
            if (preserve_live) state.player = player;
        }
        for (auto& lane : active_->automation)
            if (!preserve_live) lane.player = {};
        if (!preserve_live)
            for (auto& player : active_->waves) player = {};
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
    record_beat_ = beat_;
    performance(PerformanceKind::record_start, record_source_);
    for (uint32_t i = 0; i < midi_take_->count; ++i) {
        // Keep the duration of a short tap already released during the grace
        // window. A held key will close at its real release after the bar.
        midi_take_->notes[i].beat = 0;
        publish_note(i);
    }
    if (record_source_ && record_action_ != RecordAction::capture) {
        if (record_action_ == RecordAction::arrange) {
            // Leave sustained arrangement notes alone on a lane that is
            // already following the timeline.
            for (size_t i = 0; i < active_->sequences.size(); ++i) {
                if (active_->spec.sequences[i].source != record_source_) continue;
                const auto& player = active_->sequences[i].player;
                if (!player.mode && !player.pending) return;
            }
        }
        Event lane;
        lane.kind = EventKind::clip;
        lane.source = record_source_; lane.key = record_pattern_;
        lane.data = record_action_ == RecordAction::arrange ? 0 : uint32_t(record_action_);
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
        for (size_t i = 0; i < active_->waves.size(); ++i)
            if (active_->waves[i].mode)
                performance(PerformanceKind::applied, active_->spec.waves[i].key, &active_->waves[i]);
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
        // A failed or abandoned save must never leave an unsaved loop running.
        if (player.mode == 1 && source == replay_source_ && player.pattern == replay_.key) {
            const double end = player.start + replay_.length;
            if (end <= beat_ + 1e-10) {
                release();
                player.mode = 2;
                player.pattern = replay_source_ = 0;
                performance(PerformanceKind::applied, source, &player);
            } else boundary(end);
        } else if (player.mode == 1 && !player.loop) {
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
        if (state.sequence != UINT32_MAX) continue; // Driven by the matching sequence above.
        const auto& spec = active_->spec.automation[i];
        update(spec.key, state.player, spec.patterns, [] {}, 0);
    }
    for (size_t i = 0; i < active_->waves.size(); ++i) {
        const auto& lane = active_->spec.waves[i];
        update(lane.key, active_->waves[i], lane.patterns, [] {}, 2);
    }
}
