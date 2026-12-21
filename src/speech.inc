// Authoring only. The renderer and exported player receive ordinary note and
// curve banks. All notes in a pattern share one timeline of syllables.
namespace {
struct Phone {
    float f1, f2, f3, voice, breath, hiss;
    float weight; // relative consonant time, zero for a vowel
    const char* glide{}; // diphthong destination
};
const std::map<std::string, Phone>& phones() {
    // Synth targets in Hz, tuned for a bright, low-pitched saw source.
    static const std::map<std::string, Phone> table{
        {"AA", {730, 1090, 2440, 1, 0, 0, 0}}, {"AE", {660, 1720, 2410, 1, 0, 0, 0}},
        {"AH", {640, 1190, 2390, 1, 0, 0, 0}}, {"AO", {570, 840, 2410, 1, 0, 0, 0}},
        {"EH", {530, 1840, 2480, 1, 0, 0, 0}}, {"ER", {490, 1350, 1690, 1, 0, 0, 0}},
        {"IH", {415, 2110, 2710, 1, 0, 0, 0}}, {"IY", {275, 2320, 3030, 1, 0, 0, 0}},
        {"UH", {440, 1020, 2240, 1, 0, 0, 0}}, {"UW", {300, 870, 2240, 1, 0, 0, 0}},
        {"OW", {520, 910, 2440, 1, 0, 0, 0, "UH"}}, {"AY", {740, 1280, 2570, 1, 0, 0, 0, "IH"}},
        {"AW", {720, 1210, 2470, 1, 0, 0, 0, "UW"}}, {"EY", {510, 1800, 2530, 1, 0, 0, 0, "IY"}},
        {"OY", {550, 940, 2440, 1, 0, 0, 0, "IH"}},
        {"R", {370, 1280, 1630, .8f, 0, 0, .15f}}, {"L", {350, 1030, 2730, .75f, 0, 0, .19f}},
        {"W", {280, 670, 2150, .8f, 0, 0, .18f}}, {"Y", {300, 2350, 2970, .8f, 0, 0, .16f}},
        {"M", {250, 980, 2100, .68f, 0, 0, .23f}}, {"N", {280, 1750, 2450, .65f, 0, 0, .21f}},
        {"NG", {300, 1950, 2540, .6f, 0, 0, .22f}},
        {"H", {720, 1150, 2670, 0, .46f, 0, .23f}}, {"F", {430, 1480, 2550, 0, .27f, .14f, .22f}},
        {"V", {400, 1310, 2400, .48f, .23f, .09f, .2f}}, {"S", {380, 2320, 2880, 0, 0, .37f, .29f}},
        {"Z", {380, 2210, 2880, .33f, 0, .32f, .26f}}, {"SH", {430, 1910, 2510, 0, .52f, .21f, .28f}},
        {"ZH", {420, 1850, 2510, .4f, .39f, .18f, .26f}},
        {"TH", {420, 1500, 2400, 0, .23f, .12f, .18f}}, {"DH", {410, 1520, 2450, .5f, .17f, .08f, .18f}},
        {"P", {300, 810, 2160, 0, .5f, .08f, .13f}}, {"B", {300, 860, 2120, .18f, .28f, 0, .12f}},
        {"T", {370, 1870, 2790, 0, .32f, .6f, .12f}}, {"D", {370, 1800, 2620, .2f, .25f, .22f, .12f}},
        {"K", {390, 1980, 2540, 0, .55f, .24f, .15f}}, {"G", {380, 1650, 2370, .21f, .4f, .08f, .15f}},
        {"CH", {420, 1990, 2580, 0, .55f, .39f, .23f}}, {"JH", {400, 1940, 2620, .3f, .45f, .21f, .21f}},
    };
    return table;
}

// Frequent irregular spellings and unstressed words. The editor can split a
// word across notes, but a document can also put a whole word on one note.
std::string english_phones(const std::string& word) {
    static const std::map<std::string, std::string> words{
        {"A","AH"}, {"I","AY"}, {"I'M","AY M"}, {"I'LL","AY L"}, {"MY","M AY"}, {"ME","M IY"},
        {"MYSELF","M AY S EH L F"}, {"HE","H IY"}, {"SHE","SH IY"}, {"WE","W IY"}, {"US","AH S"},
        {"YOU","Y UW"}, {"YOUR","Y AO R"}, {"YOU'RE","Y UH R"}, {"YOU'LL","Y UW L"}, {"OUR","AW R"},
        {"THE","DH AH"}, {"THEY","DH EY"}, {"THEIR","DH EH R"}, {"THERE","DH EH R"}, {"THAT","DH AE T"},
        {"THEN","DH EH N"}, {"THIS","DH IH S"}, {"THESE","DH IY Z"}, {"THOSE","DH OW Z"}, {"WITH","W IH DH"},
        {"WHAT","W AH T"}, {"WHERE","W EH R"}, {"WHO","H UW"}, {"WHY","W AY"}, {"HOW","H AW"},
        {"AND","AE N D"}, {"OF","AH V"}, {"OR","AO R"}, {"FOR","F AO R"}, {"TO","T UW"}, {"DO","D UW"},
        {"BE","B IY"}, {"IS","IH Z"}, {"ARE","AA R"}, {"WAS","W AH Z"}, {"WERE","W ER"}, {"AS","AE Z"},
        {"HAVE","H AE V"}, {"HAS","H AE Z"}, {"COULD","K UH D"}, {"WOULD","W UH D"}, {"SHOULD","SH UH D"},
        {"WON'T","W OW N T"}, {"DON'T","D OW N T"}, {"CAN'T","K AE N T"}, {"ALL","AO L"},
        {"GO","G OW"}, {"SO","S OW"}, {"NO","N OW"}, {"KNOW","N OW"}, {"NOW","N AW"},
        {"ONE","W AH N"}, {"TWO","T UW"}, {"FOUR","F AO R"}, {"EIGHT","EY T"}, {"NEW","N UW"},
        {"LOVE","L AH V"}, {"GIVE","G IH V"}, {"COME","K AH M"}, {"SOME","S AH M"}, {"DONE","D AH N"},
        {"LOOK","L UH K"}, {"GOOD","G UH D"}, {"BOOK","B UH K"}, {"BUILT","B IH L T"}, {"WORLD","W ER L D"},
        {"WORD","W ER D"}, {"HEART","H AA R T"}, {"HEAD","H EH D"}, {"SAID","S EH D"}, {"THROUGH","TH R UW"},
        {"DAISY","D EY Z IY"}, {"BICYCLE","B AY S IH K AH L"}, {"ANSWER","AE N S ER"}, {"HELLO","H AH L OW"},
        {"GET","G EH T"}, {"GIRL","G ER L"}, {"SING","S IH NG"}, {"SONG","S AO NG"},
        {"AA","AA"}, {"AH","AA"}, {"OH","OW"}, {"OOH","UW"}, {"LA","L AA"}, {"NA","N AA"}, {"HEY","H EY"},
    };
    const auto found = words.find(word);
    return found == words.end() ? "" : found->second;
}

std::vector<std::string> pronunciation(const Json& item) {
    const auto text = item.at("text").get<std::string>();
    const auto override_text = item.value("phonemes", std::string());
    require(text.find_first_not_of(" \t\r\n") != std::string::npos && text.size() <= 128 && override_text.size() <= 128,
            "Each syllable needs text and at most 128 bytes per field");
    std::string input = override_text.empty() ? text : override_text;
    for (char& c : input) if (c >= 'a' && c <= 'z') c -= 'a' - 'A';
    std::vector<std::string> result;
    const auto spoken = override_text.empty() ? english_phones(input) : input;
    if (!spoken.empty()) {
        for (auto i = spoken.find_first_not_of(" \t\r\n"); i != std::string::npos;) {
            const auto end = spoken.find_first_of(" \t\r\n", i);
            auto phone = spoken.substr(i, end - i);
            require(phones().contains(phone), "Unknown phoneme " + phone + " in " + text);
            result.push_back(std::move(phone));
            i = spoken.find_first_not_of(" \t\r\n", end);
        }
    } else {
        static const std::map<std::string, std::string> pairs{
            {"CH","CH"}, {"SH","SH"}, {"TH","TH"}, {"NG","NG"}, {"PH","F"}, {"CK","K"},
            {"WH","W"}, {"AR","AA R"}, {"OR","AO R"}, {"IR","ER"}, {"UR","ER"},
            {"EE","IY"}, {"EA","IY"}, {"OO","UW"}, {"OU","AW"}, {"OW","OW"}, {"AI","EY"},
            {"AY","EY"}, {"OI","OY"}, {"OY","OY"}, {"ER","ER"}, {"OA","OW"}, {"AU","AO"},
            {"AW","AO"}, {"EW","UW"}, {"EY","IY"}, {"QU","K W"}};
        static const char* letters[] = {"AE","B","K","D","EH","F","G","H","IH","JH","K","L","M",
                                        "N","AA","P","K","R","S","T","AH","V","W","K","Y","Z"};
        const auto vowel = [](char c) { return std::string_view("AEIOU").find(c) != std::string_view::npos; };
        const size_t n = input.size();
        const bool silent_e = n > 2 && input.back() == 'E' && !vowel(input[n-2]) && vowel(input[n-3]);
        for (size_t i = 0; i < input.size(); ++i) {
            const char c = input[i];
            if (c == '\'' || c == '-' || c == ' ') continue;
            require(c >= 'A' && c <= 'Z', "Use phonemes for non-English spelling");
            if (silent_e && i == n-1) break;
            if (input.compare(i, 3, "IGH") == 0) { result.emplace_back("AY"); i += 2; continue; }
            if (input.compare(i, 3, "TCH") == 0) { result.emplace_back("CH"); i += 2; continue; }
            const char next = input[i+1];
            if (i == 0 && ((c == 'K' && next == 'N') || (c == 'W' && next == 'R'))) continue;
            const auto pair = pairs.find(input.substr(i, 2));
            if (pair != pairs.end()) {
                const auto& sound = pair->second;
                const auto split = sound.find(' ');
                result.push_back(sound.substr(0, split));
                if (split != std::string::npos) result.push_back(sound.substr(split + 1));
                ++i;
            } else {
                if (i && c == input[i-1]) continue;
                const bool soft = next == 'I' || next == 'Y' || next == 'E';
                if (silent_e && i == n-3)
                    result.emplace_back(c == 'A' ? "EY" : c == 'I' ? "AY" : c == 'O' ? "OW" : c == 'U' ? "UW" : "IY");
                else if (c == 'C' && soft) result.emplace_back("S");
                else if (c == 'G' && soft) result.emplace_back("JH");
                else if (c == 'O' && i == n-1) result.emplace_back("OW");
                else if (c == 'Y' && i == n-1 && i > 0)
                    result.emplace_back(std::any_of(input.begin(), input.end(), vowel) ? "IY" : "AY");
                else result.emplace_back(letters[c - 'A']);
                if (c == 'X') result.emplace_back("S");
            }
        }
    }
    require(!result.empty() && result.size() <= 24, "Use 1..24 phonemes per syllable");
    return result;
}

void speech_point(CurvePattern& curve, double beat, std::vector<float> values) {
    auto& points = curve.points;
    if (!points.empty() && beat <= points.back().beat + 1e-10) {
        points.back().values = std::move(values);
        return;
    }
    // Preserve both ends of a plateau, dropping only redundant middle knots.
    if (points.size() >= 2 && points.back().values == values && points[points.size()-2].values == values)
        points.pop_back();
    points.push_back({beat, std::move(values)});
    require(points.size() <= 4096, "Speech pattern exceeds curve capacity");
}

// The Formant voice interpolates between .968 and 1.108 times the MIDI
// frequency. Keep that interface so already wired voices can sing as well.
void sing_pitch(CurvePattern& accent, double beat, double end, float vibrato) {
    constexpr float unison = .032f / .14f;
    speech_point(accent, beat, {unison});
    if (vibrato > 0 && end - beat > .5) {
        // Delay the onset, then swell to +/-36 cents at full depth. Sample
        // the rounded crests of a sine, interpolating across zero crossings.
        speech_point(accent, beat + .4, {unison});
        for (int half = 0; beat + .4 + half * .2 < end; ++half) {
            for (int k = 1; k <= 3; ++k) {
                const double at = beat + .4 + half * .2 + k * .05;
                if (at >= end) break;
                const auto amount = float(std::min({1., (at - beat - .4) / .55, (end - at) / .2}));
                const float wave = (half % 2 ? -1.f : 1.f) * (k == 2 ? 1.f : .70710678f);
                speech_point(accent, at, {unison + .15f * vibrato * amount * wave});
            }
        }
    }
    speech_point(accent, end, {unison});
}

void articulate(const Json& s, Speech& speech, bool sing, float vibrato) {
    const double beat = s.at("beat"), length = s.at("duration");
    const float stress = s.value("stress", .65f), articulation = s.value("articulation", .5f);
    require(stress >= 0 && stress <= 1 && articulation >= 0 && articulation <= 1,
            "Speech stress and articulation must be in 0..1");
    auto& formants = speech.controls.at("formants").patterns.back();
    auto& voice = speech.controls.at("voicing").patterns.back();
    auto& breath = speech.controls.at("breath").patterns.back();
    auto& hiss = speech.controls.at("hiss").patterns.back();
    auto& accent = speech.controls.at("accent").patterns.back();
    const auto tokens = pronunciation(s);
    double consonants = 0;
    size_t vowels = 0;
    for (const auto& token : tokens) {
        const auto weight = phones().at(token).weight;
        consonants += weight;
        if (weight == 0) ++vowels;
    }
    const auto end = std::min(formants.length, beat + length);
    const double span = end - beat;
    // Budget consonants in beats, not a fraction of a held note. Compress
    // clusters on quick notes, always reserving room for the vowel.
    const double consonant_time = vowels ? std::min(span * .65, consonants * (.32 + .65 * articulation)) : span;
    double start = beat;
    if (sing) sing_pitch(accent, beat, end, vibrato);
    else {
        speech_point(accent, beat, {0});
        speech_point(accent, beat + span * .12, {stress});
        speech_point(accent, end, {0});
    }
    speech_point(formants, beat, formants.points.back().values);
    float previous = 0;
    for (size_t i = 0; i < tokens.size(); ++i) {
        const auto& token = tokens[i];
        const auto& p = phones().at(token);
        const double duration = p.weight ? p.weight * consonant_time / consonants : (span - consonant_time) / vowels;
        const double stop = i+1 == tokens.size() ? end : start + duration;
        const auto time = [&](double f) { return start + (stop-start)*f; };
        const bool plosive = token.size() == 1 && std::string_view("PBTDKG").find(token[0]) != std::string_view::npos;
        // Shape aspiration with the *following* vowel. Hold the nucleus of a
        // diphthong steady until the final glide, even on multi-beat notes.
        const auto& onset = token == "H" && i+1 < tokens.size() ? phones().at(tokens[i+1]) : p;
        const std::vector<float> tract{onset.f1, onset.f2, onset.f3};
        speech_point(formants, std::min(time(.28), start + .075), tract);
        if (p.glide) {
            const auto& target = phones().at(p.glide);
            speech_point(formants, std::max(time(.48), stop - .35), tract);
            speech_point(formants, std::max(time(.91), stop - .04), {target.f1, target.f2, target.f3});
        } else {
            speech_point(formants, std::max(time(.84), stop - .045), tract);
        }
        const float amplitude = p.voice * (.68f + .32f * stress);
        speech_point(voice, start, {previous});
        speech_point(voice, std::min(time(.2), start + .035), {amplitude});
        previous = i+1 == tokens.size() ? 0 : amplitude;
        speech_point(voice, std::max(time(.8), stop - .055), {amplitude});
        speech_point(voice, stop, {previous});
        const auto noise = [&](CurvePattern& lane, float level) {
            if (!level) return;
            const float peak = level * (.6f + .8f * articulation);
            speech_point(lane, time(plosive ? .52 : 0), {0});
            speech_point(lane, time(plosive ? .60 : .14), {peak});
            if (!plosive) speech_point(lane, time(.81), {peak * .9f});
            speech_point(lane, stop, {0});
        };
        noise(breath, p.breath);
        noise(hiss, p.hiss);
        start = stop;
    }
}
} // namespace

Speech compile_speech(const Node& node) {
    static const Json empty_bank{{"patterns", Json::array()}};
    const auto& bank = node.data.empty() ? empty_bank : node.data;
    validate_bank(bank);
    Speech result;
    const auto key = stable_key(node.id + ":" + std::to_string(node.incarnation));
    auto clips = bank_clips(bank);
    // Clip transposition affects pitch only. The vocal tract stays the same size.
    for (auto& clip : clips) clip.transpose = 0;
    for (const auto& port : registry().at("sequencer.speech").outputs) {
        if (port.kind != "signal") continue;
        auto& lane = result.controls[port.id];
        lane.key = key;
        lane.clips = clips;
        lane.length = 1;
        lane.idle = port.id == "formants" ? std::vector<float>{400, 1200, 2500} : std::vector<float>{0};
        lane.points.push_back({0, lane.idle});
        for (uint32_t c = 0; c < lane.idle.size(); ++c)
            lane.targets.push_back(parameter_key(node, "output/" + port.id, c));
    }
    Node midi = node;
    midi.data["patterns"] = Json::array();
    std::map<std::string, size_t> counts;
    for (const auto& pattern : bank.at("patterns")) {
        const double length = pattern.at("length");
        const auto& syllables = pattern.at("syllables");
        require(length >= .015625 && length <= 65536 && syllables.is_array() && syllables.size() <= 1024,
                "Invalid speech pattern length or syllables");
        const auto id = pattern.at("id").get<std::string>();
        const auto mode = pattern.value("mode", std::string("speak"));
        const auto vibrato = pattern.value("vibrato", 0.);
        require(mode == "speak" || mode == "sing", "Speech mode must be speak or sing");
        require(vibrato >= 0 && vibrato <= 1, "Speech vibrato must be in 0..1");
        require(pattern.value("loop", Json(true)).is_boolean(), "Speech loop must be a boolean");
        for (auto& [port, lane] : result.controls)
            lane.patterns.push_back({stable_key(id), length, true, {{0, lane.idle}}});
        // Old projects embedded one note in each syllable. An explicit piano
        // roll, including an empty one, always takes precedence over that data.
        const bool legacy = !pattern.contains("notes");
        Json notes = legacy ? Json::array() : pattern.at("notes");
        require(notes.is_array() && notes.size() <= 1024, "Expected up to 1024 speech notes");
        for (const auto& note : notes) {
            require(note.is_object() && note.contains("note"), "Speech expects piano roll notes");
            const auto pitch = note.at("note"), velocity = note.value("velocity", Json(100)),
                       channel = note.value("channel", Json(0));
            require(pitch.is_number_integer() && pitch >= 0 && pitch <= 127 &&
                    velocity.is_number_integer() && velocity >= 1 && velocity <= 127 &&
                    channel.is_number_integer() && channel >= 0 && channel <= 15, "Invalid speech note");
        }
        double last = 0;
        for (const auto& s : syllables) {
            const double beat = s.at("beat"), duration = s.at("duration");
            require(beat >= 0 && beat >= last - 1e-10 && duration > 0 && beat + duration <= length + 1e-10,
                    "Speech syllables must be ordered, non-overlapping and within the pattern");
            last = beat + duration;
            if (legacy) {
                const auto pitch = s.value("note", Json(48)), velocity = s.value("velocity", Json(106));
                require(pitch.is_number_integer() && pitch >= 0 && pitch <= 127 && velocity.is_number_integer() &&
                        velocity >= 1 && velocity <= 127, "Invalid speech pitch or velocity");
                notes.push_back({{"note", pitch}, {"velocity", velocity}, {"beat", beat}, {"duration", duration}});
            }
            articulate(s, result, mode == "sing", float(vibrato));
        }
        for (const auto& [port, lane] : result.controls) {
            counts[port] += lane.patterns.back().points.size();
            require(counts[port] <= 4096, "Speech bank exceeds curve capacity");
        }
        midi.data["patterns"].push_back({{"id", id}, {"length", length}, {"notes", std::move(notes)}});
    }
    result.sequence = compile_sequence_bank(midi);
    return result;
}
