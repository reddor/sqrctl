Json Engine::sequence_request(const std::string& method, const Json& params) {
    service();
    const auto state = take_.value("state", std::string());
    const bool capturing = state == "pending" || state == "recording" || state == "finishing";
    auto capacity = [&](size_t count) {
        if ((renderer_ && renderer_->event_capacity() < count) ||
            (!renderer_ && sessions_["@runtime"].outbox.size() + count > config_.outbox_limit))
            throw Error("capacity", "Sequencing command queue is full");
    };
    if (method == "sequencer.launch") {
        const auto& actions = params.at("actions");
        const double quantum = params.value("quantization", 4.0);
        if (!actions.is_array() || actions.empty() || actions.size() > 256 || !std::isfinite(quantum) ||
            quantum < 0 || quantum > 64)
            throw Error("invalid_launch", "Expected 1..256 lane actions and 0..64 beat quantization");
        std::vector<Event> events;
        std::set<std::string> lanes;
        const uint64_t batch = ++performance_counter_;
        for (const auto& action : actions) {
            const auto id = action.at("nodeId").get<std::string>();
            const auto found = document_.nodes.find(id);
            if (found == document_.nodes.end() || !lanes.insert(id).second ||
                (found->second.type != "sequencer" && found->second.type != "automation" &&
                 found->second.type != "sequencer.wave") ||
                !found->second.data.contains("patterns"))
                throw Error("invalid_launch", "Each action must name a different pattern-bank node");
            const auto& node = found->second;
            if (!node.data.value("enabled", true))
                throw Error("invalid_launch", "Enable the lane before launching");
            const auto kind = action.value("action", std::string("launch"));
            Event e;
            e.kind = EventKind::clip;
            e.source = stable_key(id + ":" + std::to_string(node.incarnation));
            e.frame = renderer_ ? renderer_->frame() : 0;
            e.barrier = structure_revision_;
            e.origin = batch;
            if (kind == "launch") {
                const auto pattern = action.at("patternId").get<std::string>();
                const auto& patterns = node.data.at("patterns");
                const auto selected = std::find_if(patterns.begin(), patterns.end(),
                                                   [&](const auto& p) { return p.at("id") == pattern; });
                if (selected == patterns.end())
                    throw Error("not_found", "Pattern no longer exists");
                e.key = stable_key(pattern);
                const bool loop = node.type != "sequencer.wave" || selected->value("loop", true);
                e.data = 1 | (action.value("loop", loop) ? 0 : 4);
            } else if (kind == "stop")
                e.data = 2;
            else if (kind == "return")
                e.data = 0;
            else
                throw Error("invalid_launch", "Unknown lane action");
            events.push_back(e);
        }
        capacity(events.size() + 1);
        for (const auto& e : events)
            runtime_event(e);
        Event commit;
        commit.kind = EventKind::clip_commit;
        commit.origin = batch;
        commit.value = float(quantum);
        commit.frame = renderer_ ? renderer_->frame() : 0;
        commit.barrier = structure_revision_;
        runtime_event(commit);
        return {{"batch", std::to_string(batch)}};
    }
    if (method == "sequencer.record") {
        const auto action = params.at("action").get<std::string>();
        if (action != "start" && action != "stop")
            throw Error("invalid_record", "Record action must be start or stop");
        if (action == "start" && capturing)
            throw Error("recording", "A recording is already active");
        if (action == "stop" && !capturing)
            return {{"state", state}};
        const bool launch_pattern = action == "start" && params.contains("patternId");
        const bool stop_lane = action == "start" && params.value("stopLane", false);
        const double quantum = params.value("quantization", 4.0);
        if (!std::isfinite(quantum) || quantum < 0 || quantum > 64)
            throw Error("invalid_record", "Record quantization must be 0..64 beats");
        capacity(1);
        Event event;
        event.kind = EventKind::record;
        // Positive values encode start + quantization; zero finishes/cancels.
        event.value = action == "start" ? float(quantum + 1) : 0;
        event.frame = renderer_ ? renderer_->frame() : 0;
        event.barrier = structure_revision_;
        if (action == "start") {
            // A fixed tempo makes the initial take reproducible. Graph edits and
            // manual tempo changes are locked until the take has finished.
            for (const auto& [id, edge] : document_.edges)
                if (edge.to == "master" && edge.input == "bpm")
                    throw Error("recording", "Disconnect tempo modulation before recording");
            const auto node_id = params.value("nodeId", std::string());
            if (!node_id.empty()) {
                const auto found = document_.nodes.find(node_id);
                if (found == document_.nodes.end() || found->second.type != "sequencer" ||
                    !found->second.data.contains("patterns"))
                    throw Error("invalid_record", "MIDI recording needs a sequencer pattern bank");
                event.source = stable_key(node_id + ":" + std::to_string(found->second.incarnation));
            }
            if (launch_pattern || stop_lane) {
                if (node_id.empty()) throw Error("invalid_record", "Choose a MIDI recording lane");
                // One render command owns the capture and lane transition, so
                // they cannot land on different bars across worker messages.
                event.data = stop_lane ? 2 : 1;
                if (launch_pattern) {
                    const std::string id = params.at("patternId");
                    const auto& patterns = document_.nodes.at(node_id).data.at("patterns");
                    if (std::none_of(patterns.begin(), patterns.end(), [&](const auto& p) { return p.at("id") == id; }))
                        throw Error("not_found", "Recording pattern no longer exists");
                    event.key = stable_key(id);
                }
            }
            take_ = {{"id", "take-" + epoch_ + "-" + std::to_string(++performance_counter_)},
                     {"state", "pending"},
                     {"mode", node_id.empty() ? "arrangement" : "notes"},
                     {"nodeId", node_id},
                     {"incomplete", false},
                     {"spans", Json::array()},
                     {"notes", Json::array()},
                     {"start", 0},
                     {"end", 0}};
            take_open_.clear();
            take_notes_.clear();
            take_sustain_.fill(false);
            for (auto& released : take_released_)
                released.clear();
        } else
            take_["state"] = "finishing";
        runtime_event(event);
        return {{"id", take_.at("id")}, {"state", take_.at("state")}};
    }
    if (method == "sequencer.take") {
        Json result = take_;
        if (state == "ready")
            result["operations"] = take_operations();
        return result;
    }
    throw Error("unknown_method", "Unknown sequencing method");
}
void Engine::performance_output(const PerformanceEvent& event) {
    if (event.kind == PerformanceKind::overflow) {
        if (!take_.empty())
            take_["incomplete"] = true;
        performance_state_.clear();
        return;
    }
    auto close = [&](uint64_t source) {
        auto found = take_open_.find(source);
        if (found == take_open_.end())
            return;
        auto span = found->second;
        span["length"] = event.beat - span.at("beat").get<double>();
        if (span.at("length").get<double>() > 1e-9) {
            if (take_["spans"].size() < 2048)
                take_["spans"].push_back(std::move(span));
            else
                take_["incomplete"] = true;
        }
        take_open_.erase(found);
    };
    if (event.kind == PerformanceKind::record_start) {
        if (!take_.empty()) {
            take_["state"] = "recording";
            take_["start"] = event.beat;
        }
        return;
    }
    if (event.kind == PerformanceKind::record_end) {
        if (take_.empty())
            return;
        while (!take_open_.empty())
            close(take_open_.begin()->first);
        const double end = event.beat - take_.at("start").get<double>();
        for (auto& note : take_["notes"])
            if (note.at("duration").get<double>() <= 0)
                note["duration"] = std::max(1e-6, end - note.at("beat").get<double>());
        take_["state"] = "ready";
        take_["end"] = event.beat;
        return;
    }
    if (event.kind == PerformanceKind::reset) {
        performance_state_.clear();
        return;
    }
    const bool recording =
        !take_.empty() && (take_.at("state") == "recording" || take_.at("state") == "finishing");
    if (event.kind == PerformanceKind::note) {
        if (!recording || take_.at("mode") != "notes")
            return;
        const int channel = event.data & 15, pitch = (event.data >> 8) & 127,
                  value = (event.data >> 16) & 127, status = event.data & 0xf0;
        const double position = std::max(0.0, event.beat - take_.at("start").get<double>());
        const int key = channel * 128 + pitch;
        auto finish = [&](size_t index) {
            auto& note = take_["notes"][index];
            note["duration"] = std::max(1e-6, position - note.at("beat").get<double>());
        };
        if (status == 0x90 && value) {
            if (take_["notes"].size() >= 1024) {
                take_["incomplete"] = true;
                return;
            }
            take_notes_[key].push_back(take_["notes"].size());
            take_["notes"].push_back({{"beat", position},
                                      {"duration", 0},
                                      {"note", pitch},
                                      {"velocity", value},
                                      {"channel", channel}});
        } else if (status == 0x80 || (status == 0x90 && !value)) {
            auto& held = take_notes_[key];
            if (!held.empty()) {
                auto index = held.front();
                held.pop_front();
                if (take_sustain_[channel])
                    take_released_[channel].push_back(index);
                else
                    finish(index);
            }
        } else if (status == 0xb0 && pitch == 64) {
            take_sustain_[channel] = value >= 64;
            if (!take_sustain_[channel]) {
                for (auto index : take_released_[channel])
                    finish(index);
                take_released_[channel].clear();
            }
        } else if (status == 0xb0 && (pitch == 120 || pitch == 123)) {
            for (auto& [held_key, held] : take_notes_)
                if (held_key / 128 == channel) {
                    for (auto index : held) finish(index);
                    held.clear();
                }
            for (auto index : take_released_[channel]) finish(index);
            take_released_[channel].clear();
        }
        return;
    }
    const auto node = std::find_if(document_.nodes.begin(), document_.nodes.end(), [&](const auto& pair) {
        return stable_key(pair.first + ":" + std::to_string(pair.second.incarnation)) == event.source;
    });
    if (node == document_.nodes.end() || !node->second.data.contains("patterns"))
        return;
    const auto& patterns = node->second.data.at("patterns");
    const auto pattern = std::find_if(patterns.begin(), patterns.end(), [&](const auto& p) {
        return stable_key(p.at("id").template get<std::string>()) == event.pattern;
    });
    Json playing{{"mode", event.mode},
                 {"patternId", pattern == patterns.end() ? Json(nullptr) : pattern->at("id")},
                 {"start", event.start},
                 {"loop", event.loop}};
    if (event.kind == PerformanceKind::queued) {
        performance_state_[node->first]["queued"] = playing;
        return;
    }
    performance_state_[node->first] = playing;
    if (recording && take_.at("mode") == "arrangement") {
        close(event.source);
        if (event.mode) {
            Json span{{"nodeId", node->first},
                      {"beat", event.beat},
                      {"mode", event.mode},
                      {"loop", event.loop},
                      {"offset", 0}};
            if (pattern != patterns.end() && event.mode == 1) {
                span["pattern"] = *pattern;
                span["offset"] =
                    std::fmod(std::max(0.0, event.beat - event.start), pattern->at("length").get<double>());
            }
            take_open_[event.source] = std::move(span);
        }
    }
}
Json Engine::take_operations() const {
    Json operations = Json::array();
    const std::string take_id = take_.at("id");
    if (take_.at("mode") == "notes") {
        const std::string node_id = take_.at("nodeId");
        if (!document_.nodes.contains(node_id) || take_.at("notes").empty())
            return operations;
        auto data = document_.nodes.at(node_id).data;
        const double length = std::max(
            4.0, std::ceil((take_.at("end").get<double>() - take_.at("start").get<double>()) / 4) * 4);
        data["patterns"].push_back({{"id", take_id},
                                    {"name", "Recorded MIDI"},
                                    {"length", length},
                                    {"notes", take_.at("notes")},
                                    {"loop", true}});
        if (!data.contains("slots"))
            data["slots"] = Json::array();
        data["slots"].push_back(take_id);
        operations.push_back({{"op", "node.data"}, {"id", node_id}, {"data", data}});
        return operations;
    }
    std::map<std::string, Json> lanes;
    std::map<std::pair<std::string, std::string>, std::string> copies;
    size_t counter = 0;
    for (const auto& span : take_.at("spans")) {
        const std::string id = span.at("nodeId");
        if (!document_.nodes.contains(id))
            continue;
        if (!lanes.contains(id))
            lanes[id] = document_.nodes.at(id).data;
        auto& data = lanes.at(id);
        const double start = span.at("beat"), length = span.at("length"), end = start + length;
        Json clips = Json::array();
        for (const auto& clip : data.value("clips", Json::array())) {
            const double a = clip.at("beat"), b = a + clip.at("length").get<double>();
            if (a >= end - 1e-9 || b <= start + 1e-9) {
                clips.push_back(clip);
                continue;
            }
            if (a < start) {
                auto left = clip;
                left["length"] = start - a;
                clips.push_back(left);
            }
            if (b > end) {
                auto right = clip;
                right["id"] = take_id + "-split-" + std::to_string(++counter);
                right["beat"] = end;
                right["length"] = b - end;
                const auto& bank = data.at("patterns");
                const auto p = std::find_if(bank.begin(), bank.end(),
                                            [&](const auto& p) { return p.at("id") == clip.at("pattern"); });
                if (p != bank.end()) {
                    const double pattern_length = p->at("length");
                    const double phase = clip.value("offset", 0.0) + end - a;
                    if (clip.value("loop", true))
                        right["offset"] = std::fmod(phase, pattern_length);
                    else if (phase >= pattern_length && document_.nodes.at(id).type != "automation")
                        continue;
                    else
                        right["offset"] = std::min(phase, std::nextafter(pattern_length, 0.0));
                }
                clips.push_back(right);
            }
        }
        if (span.at("mode") == 1 && span.contains("pattern")) {
            const auto signature = std::make_pair(id, span.at("pattern").dump());
            if (!copies.contains(signature)) {
                const auto pattern_id = take_id + "-pattern-" + std::to_string(++counter);
                auto pattern = span.at("pattern");
                pattern["id"] = pattern_id;
                data["patterns"].push_back(pattern);
                copies[signature] = pattern_id;
            }
            clips.push_back({{"id", take_id + "-clip-" + std::to_string(++counter)},
                             {"pattern", copies.at(signature)},
                             {"beat", start},
                             {"length", length},
                             {"offset", span.at("offset")},
                             {"loop", span.at("loop")}});
        }
        data["clips"] = std::move(clips);
    }
    for (const auto& [id, data] : lanes)
        operations.push_back({{"op", "node.data"}, {"id", id}, {"data", data}});
    return operations;
}
