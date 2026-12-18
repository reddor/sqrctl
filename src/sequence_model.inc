// Pattern-bank validation and compilation. Pattern payloads reuse the note/curve
// compilers above; the bank is the shared content model for Live and Arrange.
namespace {
void validate_bank(const Json& data) {
    const auto& patterns = data.at("patterns");
    require(patterns.is_array() && patterns.size() <= 64, "Expected up to 64 patterns");
    std::set<std::string> ids;
    for (const auto& pattern : patterns) {
        const auto id = pattern.at("id").get<std::string>();
        require(valid_id(id) && ids.insert(id).second, "Pattern IDs must be unique");
        require(pattern.value("name", id).size() <= 128, "Pattern name too long");
        require(!pattern.contains("patterns") && !pattern.contains("clips"),
                "Patterns cannot contain banks or placements");
    }
    const auto slots = data.value("slots", Json::array());
    require(slots.is_array() && slots.size() <= 128, "Expected at most 128 Live slots");
    for (const auto& slot : slots)
        require(slot.is_null() || (slot.is_string() && ids.contains(slot.get<std::string>())),
                "Live slot references an unknown pattern");
}
std::vector<ClipPlacement> bank_clips(const Json& data) {
    const auto clips = data.value("clips", Json::array());
    require(clips.is_array() && clips.size() <= 256, "Expected at most 256 clips");
    std::set<std::string> ids;
    std::vector<ClipPlacement> result;
    for (const auto& clip : clips) {
        const auto id = clip.at("id").get<std::string>();
        require(valid_id(id) && ids.insert(id).second, "Clip IDs must be unique");
        const auto pattern_id = clip.at("pattern").get<std::string>();
        const auto& patterns = data.at("patterns");
        auto found = std::find_if(patterns.begin(), patterns.end(),
                                  [&](const auto& p) { return p.at("id") == pattern_id; });
        require(found != patterns.end(), "Clip references an unknown pattern");
        ClipPlacement c{stable_key(pattern_id),    clip.at("beat"),          clip.at("length"),
                        clip.value("offset", 0.0), clip.value("loop", true), clip.value("transpose", 0)};
        require(std::isfinite(c.beat) && c.beat >= 0 && std::isfinite(c.length) && c.length > 0 &&
                    c.beat + c.length <= 1e6 && std::isfinite(c.offset) && c.offset >= 0 &&
                    c.offset < found->at("length").template get<double>() && c.transpose >= -127 &&
                    c.transpose <= 127,
                "Invalid clip timing or transposition");
        result.push_back(c);
    }
    std::sort(result.begin(), result.end(), [](const auto& a, const auto& b) { return a.beat < b.beat; });
    for (size_t i = 1; i < result.size(); ++i)
        require(result[i].beat >= result[i - 1].beat + result[i - 1].length - 1e-10,
                "Clips in one lane cannot overlap");
    return result;
}
} // namespace
WaveLane compile_wave_bank(const Node& node) {
    WaveLane lane;
    lane.key = stable_key(node.id + ":" + std::to_string(node.incarnation));
    if (node.data.empty()) return lane;
    validate_bank(node.data);
    for (const auto& pattern : node.data.at("patterns")) {
        require(SampleInfo::valid_id(pattern.at("asset").get<std::string>()), "Wave pattern needs a sample ID");
        const auto start = pattern.value("startFrame", Json(0));
        const auto& end = pattern.at("endFrame");
        const auto length = pattern.at("length").get<double>();
        require(start.is_number_integer() && end.is_number_integer() && start >= 0 && start < end &&
                    end <= UINT32_MAX, "Invalid Wave source range");
        require(std::isfinite(length) && length > 0 && length <= 1e6 && pattern.value("loop", Json(true)).is_boolean(),
                "Invalid Wave pattern timing");
        lane.patterns.push_back({stable_key(pattern.at("id").get<std::string>()), length,
                                 start.get<uint32_t>(), end.get<uint32_t>()});
    }
    for (const auto& clip : bank_clips(node.data)) {
        require(clip.transpose == 0, "Wave clips cannot transpose");
        // A split creates two editable placements but no audible cut. Coalesce
        // adjacent regions only if their phase and playback mode are continuous.
        if (!lane.clips.empty()) {
            auto& prev = lane.clips.back();
            if (prev.pattern == clip.pattern && prev.loop == clip.loop &&
                std::abs(prev.beat + prev.length - clip.beat) < 1e-10) {
                const auto p = std::find_if(lane.patterns.begin(), lane.patterns.end(),
                                            [&](const auto& pattern) { return pattern.key == clip.pattern; });
                const double phase = prev.offset + prev.length - clip.offset;
                if (std::abs(prev.loop ? std::remainder(phase, p->length) : phase) < 1e-10) {
                    prev.length = clip.beat + clip.length - prev.beat;
                    continue;
                }
            }
        }
        lane.clips.push_back(clip);
    }
    return lane;
}
Sequence compile_sequence_bank(const Node& node) {
    validate_bank(node.data);
    Sequence result;
    result.source = stable_key(node.id + ":" + std::to_string(node.incarnation));
    result.length = 1;
    result.loop = false;
    size_t total = 0;
    for (const auto& data : node.data.at("patterns")) {
        Node copy = node;
        copy.data = data;
        copy.data["loop"] = false;
        auto sequence = compile_sequence(copy);
        result.patterns.push_back(
            {stable_key(data.at("id").get<std::string>()), sequence.length, std::move(sequence.events)});
        total += result.patterns.back().events.size();
    }
    require(total <= 16384, "Pattern bank exceeds note capacity");
    uint64_t key = 0;
    for (const auto& clip : bank_clips(node.data)) {
        const auto& pattern = *std::find_if(result.patterns.begin(), result.patterns.end(),
                                            [&](const auto& p) { return p.key == clip.pattern; });
        result.length = std::max(result.length, clip.beat + clip.length);
        const auto cycles = clip.loop ? size_t(std::ceil((clip.offset + clip.length) / pattern.length)) : 1;
        require(cycles <= 65536, "Clip repeat capacity exceeded");
        for (size_t cycle = 0; cycle < cycles; ++cycle) {
            for (const auto& on : pattern.events) {
                if ((on.data & 0xf0) != 0x90)
                    continue;
                const double start = cycle * pattern.length + on.beat - clip.offset;
                if (start < -1e-10 || start >= clip.length - 1e-10)
                    continue;
                const auto off =
                    std::find_if(pattern.events.begin(), pattern.events.end(), [&](const auto& e) {
                        return e.note_key == on.note_key && (e.data & 0xf0) == 0x80;
                    });
                require(off != pattern.events.end(), "Unpaired pattern note");
                const double end = std::min(clip.length, cycle * pattern.length + off->beat - clip.offset);
                const int pitch = int((on.data >> 8) & 127) + clip.transpose;
                require(pitch >= 0 && pitch < 128, "Transposed note out of range");
                ++key;
                result.events.push_back({clip.beat + std::max(0.0, start), key,
                                         (on.data & ~uint32_t(127 << 8)) | uint32_t(pitch << 8)});
                result.events.push_back(
                    {clip.beat + end, key, uint32_t(0x80 | (on.data & 15) | (pitch << 8))});
                require(result.events.size() <= 16384, "Arrangement event capacity exceeded");
            }
        }
    }
    std::stable_sort(result.events.begin(), result.events.end(), [](const auto& a, const auto& b) {
        return a.beat != b.beat ? a.beat < b.beat : (a.data & 0xf0) < (b.data & 0xf0);
    });
    return result;
}
Automation compile_automation_bank(const Node& node) {
    validate_bank(node.data);
    Automation result;
    if (node.data.at("patterns").empty()) {
        // An empty bank still owns its output width and holds the authored idle value.
        Node idle = node;
        idle.data = {{"length", 1}, {"points", {{{"beat", 0}, {"values", node.data.value("idle", Json::array({0}))}}}}};
        result = compile_automation(idle);
    }
    size_t count = 0;
    for (const auto& data : node.data.at("patterns")) {
        Node copy = node;
        copy.data = data;
        auto lane = compile_automation(copy);
        if (result.patterns.empty()) {
            result = lane;
            result.loop = false;
        }
        require(lane.targets.size() == result.targets.size(),
                "All automation patterns must have the same output width");
        count += lane.points.size();
        require(count <= 4096, "Automation bank exceeds point capacity");
        result.patterns.push_back(
            {stable_key(data.at("id").get<std::string>()), lane.length, lane.linear, std::move(lane.points)});
    }
    result.clips = bank_clips(node.data);
    for (const auto& clip : result.clips)
        require(clip.transpose == 0, "Automation clips cannot transpose");
    result.idle = node.data.value("idle", result.points.front().values);
    require(result.idle.size() == result.targets.size(), "Idle values must match automation width");
    for (float value : result.idle)
        require(std::isfinite(value) && std::abs(value) <= 1e9f, "Invalid automation idle value");
    return result;
}
