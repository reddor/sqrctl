// One bounded take per renderer. The same note onsets, pedal releases and
// durations feed the saved pattern and the first pass of a Live recording.
struct Renderer::MidiTake {
    struct Note {
        double beat{}, duration{};
        uint32_t data{};
        bool released{};
    };
    std::array<Note, 1024> notes;
    // At beat zero a keyboard message can arrive just before the start
    // command. Keep a short history of input only, never sequencer output.
    struct Input { uint64_t frame, source; uint32_t data; };
    std::array<Input, 256> recent;
    uint32_t head{}, recent_count{};
    std::array<bool, 16> sustain{};
    uint32_t count{}, first_open{};
    bool overflow{};

    void reset() noexcept {
        count = first_open = 0;
        sustain.fill(false);
        overflow = false;
    }
};

void Renderer::publish_note(uint32_t index) noexcept {
    const auto& note = midi_take_->notes[index];
    // A one-based note key identifies both the onset and its duration update.
    // For notes the two beat fields carry pattern-relative onset and duration.
    PerformanceEvent event{PerformanceKind::note, 0, record_source_, index + 1, render_frame_,
                           note.beat, note.duration, true, note.data};
    if (!performance_->push(event)) {
        midi_take_->overflow = true;
        performance_overflow_.store(true, std::memory_order_release);
    }
}

void Renderer::capture_midi(uint64_t source, uint32_t data) noexcept {
    auto& take = *midi_take_;
    if (!recording_ && !record_pending_) {
        take.recent[take.head] = {render_frame_, source, data};
        take.head = (take.head + 1) % take.recent.size();
        if (take.recent_count < take.recent.size()) ++take.recent_count;
    } else if (record_source_ && source == record_source_ && playing_) {
        capture_note(data, beat_ - record_beat_);
    }
}

void Renderer::capture_recent() noexcept {
    auto& take = *midi_take_;
    if (record_action_ == RecordAction::stop || record_action_ == RecordAction::arrange) {
        const double step = double(tempo_) / (60 * active_->spec.sample_rate);
        for (auto i = take.recent_count; i; --i) {
            const auto& input = take.recent[(take.head + take.recent.size() - i) % take.recent.size()];
            if (input.source != record_source_) continue;
            const double age = (render_frame_ - input.frame) * step + (record_beat_ - beat_);
            capture_note(input.data, -age);
        }
    }
    take.recent_count = 0;
}

void Renderer::capture_note(uint32_t data, double position) noexcept {
    auto& take = *midi_take_;
    const auto status = data & 0xf0, channel = data & 15, pitch = (data >> 8) & 127;
    const bool pedal = status == 0xb0 && pitch == 64;
    // Accept a slightly anticipated downbeat, never a whole preceding beat.
    // Pending notes stay private until the boundary so cancellation is empty.
    if (record_pending_ && -position > std::min(.25, .125 * tempo_ / 60) + 1e-10) return;
    if (pedal) take.sustain[channel] = (data >> 16 & 127) >= 64;
    if (status == 0x90 && (data >> 16 & 127)) {
        if (take.count == take.notes.size()) {
            take.overflow = true;
            return;
        }
        const auto i = take.count++;
        take.notes[i] = {position, 0, data};
        if (recording_) publish_note(i);
        return;
    }
    const bool off = status == 0x80 || status == 0x90;
    const bool all = status == 0xb0 && (pitch == 120 || pitch == 123);
    if (!off && !all && !(pedal && !take.sustain[channel])) return;
    for (auto i = take.first_open; i < take.count; ++i) {
        auto& note = take.notes[i];
        if (note.duration || (note.data & 15) != channel) continue;
        if (off) {
            if (note.released || (note.data & 0x7f00) != (data & 0x7f00)) continue;
            note.released = true;
            if (take.sustain[channel]) break;
        } else if (!all && !note.released) continue;
        note.duration = std::max(1e-6, position - note.beat);
        if (recording_) publish_note(i);
        if (off) break; // Overlapping notes of the same pitch release in FIFO order.
    }
    while (take.first_open < take.count && take.notes[take.first_open].duration) ++take.first_open;
}

const NotePattern* Renderer::playing_pattern(const Sequence& lane, uint64_t key) const noexcept {
    if (key && replay_source_ == lane.source && key == replay_.key) return &replay_;
    const auto p = std::find_if(lane.patterns.begin(), lane.patterns.end(),
                                [&](const auto& pattern) { return pattern.key == key; });
    return p == lane.patterns.end() ? nullptr : &*p;
}

void Renderer::finish_recording(uint64_t replay_key, bool interrupted) noexcept {
    if (!recording_ && !record_pending_) return;
    const auto& take = *midi_take_;
    if (record_pending_) performance(PerformanceKind::record_start, record_source_);
    const bool incomplete = recording_ && (interrupted || take.overflow);
    if (incomplete) performance(PerformanceKind::overflow);
    performance(PerformanceKind::record_end, record_source_);
    const bool replay = replay_key && recording_ && record_action_ == RecordAction::stop && take.count && !incomplete;
    recording_ = record_pending_ = false;
    if (!replay) return;

    // Queue on the audio clock now, even if the save crosses the downbeat.
    // Storage was reserved at construction. Match compile_sequence's note
    // keys and ordering so installing the bank preserves the playback cursor.
    replay_source_ = record_source_;
    replay_.key = replay_key;
    const double end = beat_ - record_beat_;
    replay_.length = std::max(4.0, std::ceil((end - 1e-9) / 4) * 4);
    auto& events = replay_.events;
    events.clear();
    for (uint32_t i = 0; i < take.count; ++i) {
        const auto& n = take.notes[i];
        if (n.beat >= replay_.length) continue;
        const double duration = n.duration ? n.duration : std::max(1e-6, end - n.beat);
        events.push_back({n.beat, i + 1, n.data});
        events.push_back({n.beat + std::min(duration, replay_.length - n.beat), i + 1,
                          (n.data & 0x7f0f) | 0x80});
    }
    std::sort(events.begin(), events.end(), [](const auto& a, const auto& b) {
        return std::tuple(a.beat, a.data & 0xf0, a.note_key) < std::tuple(b.beat, b.data & 0xf0, b.note_key);
    });
    Event launch;
    launch.kind = EventKind::clip;
    launch.source = replay_source_;
    launch.key = replay_key;
    launch.data = 1;
    dispatch(launch);
    launch.kind = EventKind::clip_commit;
    launch.value = 4;
    dispatch(launch);
}
