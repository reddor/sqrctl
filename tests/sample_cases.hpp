void sample_tests() {
    const std::string id = "sha256:e4e8e75bedc3108f8c2f1b461043fe7597fa37ae174d191254abd5032926a085";
    auto wav = [](uint32_t bits) {
        std::vector<uint8_t> bytes;
        auto put = [&](uint32_t n, unsigned count = 4) {
            for (unsigned i = 0; i < count; ++i)
                bytes.push_back(uint8_t(n >> (8 * i)));
        };
        put(0x46464952);
        put(46 + bits / 2);
        put(0x45564157);
        put(0x4b4e554a);
        put(1);
        put(42, 2); // Odd JUNK chunk with pad.
        put(0x20746d66);
        put(16);
        put(bits == 32 ? 3 : 1, 2);
        put(2, 2);
        put(24000);
        put(24000 * bits / 4);
        put(bits / 4, 2);
        put(bits, 2);
        put(0x61746164);
        put(bits / 2);
        if (bits == 32) {
            put(0x3f000000);
            put(0xbf800000);
            put(0x80000000);
            put(0x3e800000);
        } else {
            for (auto v : {0x400000, 0x800000, 0, 0x200000})
                put(v >> (24 - bits), bits / 8);
        }
        return bytes;
    };
    auto rejects = [](auto action) {
        try {
            action();
        } catch (const std::exception&) {
            return true;
        }
        return false;
    };
    test("canonical WAV IDs across encodings and metadata, bounded malformed input", [&] {
        for (auto bits : {16, 24, 32}) {
            auto input = wav(bits);
            const auto s = decode_wav(input);
            CHECK(s.info.id == id && s.info.rate == 24000 && s.info.frames == 2 && s.info.channels == 2);
            CHECK(!std::signbit(s.pcm->at(2)));
            input[20] = 77;
            CHECK(decode_wav(input).info.id == id);
            for (size_t n = 0; n < input.size(); ++n)
                CHECK(rejects([&] { decode_wav(std::span(input).first(n)); }));
        }
        auto bad = wav(32);
        bad.back() = 0x7f;
        bad[bad.size() - 2] = 0xc0;
        CHECK(rejects([&] { decode_wav(bad); }));
        bad = wav(16);
        bad[32] = 0;
        CHECK(rejects([&] { decode_wav(bad); }));
        bad = wav(16);
        bad[19] = 255;
        CHECK(rejects([&] { decode_wav(bad); }));
        CHECK(rejects([] { make_sample(48000, 2, {1}); }));
        CHECK(make_sample(48000, 2, {.5f, -1, 0, .25f}).info.id != id);
    });
    test("Wave placements seek, interpolate, repeat and stop at sample boundaries", [&] {
        Engine e;
        const auto sound = decode_wav(wav(16));
        e.register_sample(sound);
        const double tick = 1. / 24000;
        Json bank = {{"patterns", {{{"id", "p"}, {"asset", id}, {"endFrame", 2}, {"length", 4*tick}}}},
                     {"slots", {"p"}},
                     {"clips", {{{"id", "a"}, {"pattern", "p"}, {"beat", tick}, {"length", 8*tick}},
                                {{"id", "b"}, {"pattern", "p"}, {"beat", 10*tick}, {"length", 8*tick},
                                 {"loop", false}}}}};
        edit(e, Json::array({node("wave", "sequencer.wave", Json::object(), "root", bank),
                             wire("a", "wave", "out", "master", "audio")}));
        auto plan = decode_plan(e.plan_bytes());
        CHECK(plan.waves.size() == 1 && plan.samples.size() == 1 && encode_plan(plan) == e.plan_bytes());
        plan.samples[0] = sound;
        plan.waves[0].patterns[0].end = 3;
        CHECK(rejects([&] { PreparedPlan invalid(plan); }));
        plan.waves[0].patterns[0].end = 2;
        plan.waves[0].clips[1].beat = tick;
        CHECK(rejects([&] { PreparedPlan invalid(plan); }));
        auto& r = *e.renderer();
        CHECK(render(r, 1)[0][0] == 0);
        call(e, "transport", {{"action", "play"}});
        auto out = render(r, 15);
        const std::vector<float> expected{0, .5f, .25f, 0, .25f, .5f, .25f, 0, .25f, 0, .5f, .25f, 0, 0, 0};
        for (size_t i = 0; i < expected.size(); ++i)
            CHECK(std::abs(out[0][i] - expected[i]) < 1e-6);
        CHECK(out[1][3] == .25f && out[1][4] == -.375f && out[1][13] == .125f);
        call(e, "transport", {{"action", "seek"}, {"beat", 6*tick}});
        CHECK(std::abs(render(r, 1)[0][0] - .25f) < 1e-6);
        call(e, "transport", {{"action", "stop"}});
        CHECK(render(r, 1)[1][0] == 0);
        call(e, "transport", {{"action", "seek"}, {"beat", 3*tick}});
        call(e, "transport", {{"action", "play"}});
        CHECK(std::abs(render(r, 1)[1][0] - .25f) < 1e-6);
    });
    test("Wave Live launch uses source trim, keeps phase through edits and returns to Arrange", [&] {
        Engine e;
        auto sound = make_sample(48000, 1, {1, .2f, .4f, .6f, .8f, 1});
        e.register_sample(sound);
        const double tick = 1. / 24000;
        Json bank = {{"patterns", {{{"id", "p"}, {"asset", sound.info.id}, {"startFrame", 1},
                                    {"endFrame", 5}, {"length", 4*tick}, {"loop", false}}}},
                     {"slots", {"p"}}};
        edit(e, Json::array({node("wave", "sequencer.wave", Json::object(), "root", bank),
                             wire("a", "wave", "out", "master", "audio")}));
        auto& r = *e.renderer();
        call(e, "transport", {{"action", "play"}});
        render(r, 1);
        call(e, "sequencer.launch", {{"quantization", 4*tick}, {"actions", {{{"nodeId", "wave"}, {"patternId", "p"}}}}});
        auto out = render(r, 5);
        CHECK(out[0] == out[1] && out[0][1] == 0 && out[0][4] == .4f);
        edit(e, Json::array({node("unrelated", "constant")}));
        auto tail = render(r, 4);
        CHECK(tail[0][0] == .6f && tail[0][2] == 0 && tail[1][3] == 0);
        call(e, "sequencer.launch", {{"quantization", 0}, {"actions", {{{"nodeId", "wave"}, {"patternId", "p"}, {"loop", true}}}}});
        CHECK(render(r, 7)[0][6] == .6f);
        call(e, "sequencer.launch", {{"quantization", 0}, {"actions", {{{"nodeId", "wave"}, {"action", "return"}}}}});
        CHECK(render(r, 1)[0][0] == 0);
    });
    test("Wave phase follows tempo across uneven callbacks and preserves single-frame cuts", [&] {
        Engine e;
        auto sound = make_sample(48000, 1, {0, .25f, .5f, .75f});
        e.register_sample(sound);
        const double tick = 1. / 24000;
        Json bank = {{"patterns", {{{"id", "a"}, {"asset", sound.info.id}, {"startFrame", 2},
                                    {"endFrame", 3}, {"length", tick}},
                                   {{"id", "b"}, {"asset", sound.info.id}, {"endFrame", 4}, {"length", 4*tick}}}},
                     {"clips", {{{"id", "first"}, {"pattern", "a"}, {"beat", 0}, {"length", tick}},
                                {{"id", "rest"}, {"pattern", "b"}, {"beat", tick}, {"length", 1}}}}};
        edit(e, Json::array({node("wave", "sequencer.wave", Json::object(), "root", bank),
                             wire("a", "wave", "out", "master", "audio")}));
        call(e, "transport", {{"action", "play"}});
        auto& r = *e.renderer();
        CHECK(render(r, 1)[0][0] == .5f);
        CHECK(render(r, 131)[0][130] == .5f);
        edit(e, Json::array({{{"op", "parameter.set"}, {"nodeId", "master"}, {"portId", "bpm"}, {"values", {60}}}}));
        // Master parameters are smoothed. The first block keeps the old
        // transport rate and subsequent blocks use the published tempo.
        CHECK(std::abs(render(r, 35)[0][0] - .75f) < 1e-6);
        render(r, 4800);
        CHECK(std::abs(r.tempo() - 60) < .001);
        const double start = r.beat(), step = r.tempo() / (60. * 48000);
        const auto out = render(r, 13);
        for (size_t i = 0; i < 13; ++i) {
            const double phase = std::fmod((start + i * step) / tick - 1, 4.);
            const double expected = phase < 3 ? phase * .25 : (4 - phase) * .75;
            CHECK(std::abs(out[1][i] - expected) < 1e-6);
        }
    });
    test("Wave split is seamless, Live recording snapshots the asset and followers can relink it", [&] {
        Engine e;
        const auto sound = decode_wav(wav(16));
        e.register_sample(sound);
        Json bank = {{"patterns", {{{"id", "p"}, {"asset", id}, {"endFrame", 2}, {"length", 1}}}},
                     {"clips", {{{"id", "a"}, {"pattern", "p"}, {"beat", 0}, {"length", .25}},
                                {{"id", "b"}, {"pattern", "p"}, {"beat", .25}, {"length", .75}, {"offset", .25}}}}};
        const auto graph = Json::array({node("wave", "sequencer.wave", Json::object(), "root", bank),
                                       wire("w", "wave", "out", "master", "audio")});
        edit(e, graph);
        CHECK(e.document().sample_dependencies() == std::set<std::string>{id} && !e.release_sample(id));
        CHECK(decode_plan(e.plan_bytes()).waves[0].clips.size() == 1);
        call(e, "transport", {{"action", "seek"}, {"beat", .25}});
        call(e, "transport", {{"action", "play"}});
        CHECK(render(*e.renderer(), 1)[0][0] == .25f);
        call(e, "sequencer.record", {{"action", "start"}, {"quantization", 0}});
        call(e, "sequencer.launch", {{"quantization", 0}, {"actions", {{{"nodeId", "wave"}, {"patternId", "p"}}}}});
        render(*e.renderer(), 12000);
        call(e, "sequencer.record", {{"action", "stop"}});
        render(*e.renderer(), 1);
        const auto take = call(e, "sequencer.take").at("result");
        CHECK(take.at("operations").size() == 1);
        const auto& data = take.at("operations")[0].at("data");
        CHECK(data.at("patterns").size() == 2 && data.at("patterns")[1].at("asset") == id);
        edit(e, take.at("operations"));
        CHECK(decode_plan(e.plan_bytes()).samples.size() == 1);

        Engine server({48000, false, false}), follower({48000, true, true});
        auto descriptor = sound;
        descriptor.pcm.reset();
        server.register_sample(descriptor);
        edit(server, graph);
        follower.connect_upstream();
        pump(server, follower);
        call(follower, "transport", {{"action", "play"}});
        CHECK(render(*follower.renderer(), 1)[0][0] == 0);
        follower.register_sample(sound);
        CHECK(render(*follower.renderer(), 1)[0][0] > .49f);
    });
    const auto ops = Json::array({node("hit", "sample", {{"gate", {1}}}, "root", {{"asset", id}}),
                                  node("copy", "sample", {{"gate", {0}}}, "root", {{"asset", id}}),
                                  wire("a", "hit", "out", "master", "audio"),
                                  wire("b", "copy", "out", "master", "audio")});
    test("deduplicated sample plan, stereo cursor, rate conversion and migration", [&] {
        Engine e;
        e.register_sample(decode_wav(wav(16)));
        e.register_sample(decode_wav(wav(24)));
        edit(e, ops);
        const auto info = call(e, "plan").at("result");
        CHECK(info.at("sampleCount") == 1 && info.at("sampleBytes") == 16);
        auto plan = decode_plan(e.plan_bytes());
        CHECK(plan.samples.size() == 1 && plan.samples.front().info.id == id && !plan.samples.front().pcm);
        CHECK(encode_plan(plan) == e.plan_bytes());
        CHECK(rejects([&] { PreparedPlan unresolved(plan); }));
        auto first = render(*e.renderer(), 1);
        CHECK(first[0][0] == .5f && first[1][0] == -1);
        edit(e, Json::array({node("unrelated", "constant")}));
        auto next = render(*e.renderer(), 4);
        CHECK(next[0] == std::vector<float>({.25f, 0, 0, 0}));
        CHECK(next[1] == std::vector<float>({-.375f, .25f, .125f, 0}));
        CHECK(!e.release_sample(id));
        call(e, "asset.put", {{"id", id}, {"samples", {1}}}, "test", false);
        edit(e,
             Json::array({{{"op", "node.delete"}, {"id", "hit"}}, {{"op", "node.delete"}, {"id", "copy"}}}));
        CHECK(!e.release_sample(id)); // Old plan still playing.
        render(*e.renderer(), 1);
        CHECK(e.release_sample(id));
    });
    test("external renderer verifies hash, rejects missing audio and pins active PCM", [&] {
        auto sample = decode_wav(wav(32));
        auto plan = compile(document(ops), 48000, true, {{id, sample}});
        CHECK(plan.samples[0].pcm == sample.pcm);
        auto bytes = encode_plan(plan);
        auto* r = sqr_render_create(0);
        auto install = [&] { return sqr_render_install(r, bytes.data(), uint32_t(bytes.size())); };
        CHECK(!install());
        CHECK(!sqr_render_sample_reserve(r, id.c_str(), 24000, 2, UINT32_MAX));
        CHECK(sqr_render_sample_reserve(r, id.c_str(), 24000, 2, 2));
        CHECK(!sqr_render_sample_finish(r, 1));
        auto* pcm = sqr_render_sample_reserve(r, id.c_str(), 24000, 2, 2);
        CHECK(pcm);
        std::copy(sample.pcm->begin(), sample.pcm->end(), pcm);
        CHECK(sqr_render_sample_finish(r, 1) && install());
        CHECK(!sqr_render_sample_release(r, id.c_str()));
        float output[4]{};
        sqr_render_process(r, output, 2, 1);
        CHECK(output[0] == .5f && output[1] == -1);
        plan.samples[0].info.rate = 44100;
        bytes = encode_plan(plan);
        CHECK(!install());
        sqr_render_process(r, output, 2, 1);
        CHECK(output[0] == .25f && output[1] == -.375f);
        CHECK(!sqr_render_sample_release(r, id.c_str()));
        bytes = encode_plan(compile(Document{}));
        CHECK(install());
        sqr_render_process(r, output, 2, 1);
        CHECK(sqr_render_sample_release(r, id.c_str()));
        sqr_render_destroy(r);
    });
    test("follower can resolve a missing shared sample after receiving the graph", [&] {
        Engine server({48000, false, false}), follower({48000, true, true});
        auto descriptor = decode_wav(wav(16));
        descriptor.pcm.reset();
        server.register_sample(descriptor);
        edit(server, ops);
        follower.connect_upstream();
        pump(server, follower);
        CHECK(follower.document().sample_dependencies() == std::set<std::string>{id});
        CHECK(decode_plan(follower.plan_bytes()).samples.empty());
        CHECK(render(*follower.renderer(), 1)[0][0] == 0);
        follower.register_sample(decode_wav(wav(24)));
        CHECK(render(*follower.renderer(), 1)[0][0] == .5f);
        follower.renderer()->panic();
        CHECK(render(*follower.renderer(), 1)[0][0] == 0);
    });
    test("empty sampler, trim, tuning, region validation and versioned plans", [&] {
        Engine e;
        const auto sound = make_sample(48000, 1, {0, 1, 2, 3, 4, 5, 6});
        e.register_sample(sound);
        edit(e, Json::array({node("hit", "sample", {{"gate", {1}}, {"pitch", {440}}}),
                             wire("a", "hit", "out", "master", "audio")}));
        CHECK(render(*e.renderer(), 1)[0][0] == 0);
        Json settings = {{"asset", sound.info.id}, {"startFrame", 1}, {"endFrame", 5},
                         {"rootNote", 69}, {"tuneCents", 1200}, {"gain", .125}};
        edit(e, Json::array({{{"op", "node.data"}, {"id", "hit"}, {"data", settings}}}));
        CHECK(render(*e.renderer(), 4)[0] == std::vector<float>({.125f, .375f, 0, 0}));
        auto p = decode_plan(e.plan_bytes());
        CHECK(p.sample_regions.size() == 1 && p.sample_regions[0].end == 5);
        p.samples[0] = sound;
        p.sample_regions[0].loop_end = 6;
        CHECK(rejects([&] { PreparedPlan invalid(p); }));
        for (auto bad : {Json{{"startFrame", -1}}, Json{{"loopStart", 0}}, Json{{"endFrame", 8}},
                         Json{{"loopEnd", 1}}, Json{{"loopStart", 2.5}}, Json{{"mode", "invalid"}}}) {
            auto candidate = settings;
            candidate.update(bad);
            CHECK(rejects([&] {
                compile(document(Json::array({node("bad", "sample", Json::object(), "root", candidate)})),
                        48000, true, {{sound.info.id, sound}});
            }));
        }
    });
    test("sampler gate parameters release and retrigger without smoothing", [&] {
        Engine e;
        auto sound = make_sample(48000, 1, {.125f, .25f, .375f, .5f});
        e.register_sample(sound);
        edit(e, Json::array({node("hit", "sample", {{"gate", {1}}}, "root",
                                  {{"asset", sound.info.id}, {"mode", "loop"}, {"loopEnd", 2}}),
                             wire("a", "hit", "out", "master", "audio")}));
        for (auto frame : {3, 7})
            call(e, "parameter.schedule", {{"nodeId", "hit"}, {"portId", "gate"},
                                           {"values", {frame == 3 ? 0 : 1}}, {"frame", std::to_string(frame)}});
        CHECK(render(*e.renderer(), 9)[0] == std::vector<float>({.125f, .25f, .125f, .25f, .375f, .5f, 0, .125f, .25f}));
    });
    test("sustain loop wraps fractional pitch, releases into tail and retriggers on voice steal", [&] {
        const auto sound = make_sample(48000, 1, {0, .125f, .25f, .5f, .75f, 1});
        auto play = [&](std::string mode, unsigned pitch, unsigned off, unsigned frames) {
            Engine e;
            e.register_sample(sound);
            edit(e, Json::array({node("keyboard", "midi.input"),
                                 node("synth", "instrument", Json::object(), "root", {{"voices", 1}}),
                                 node("note", "note", Json::object(), "synth"),
                                 node("hit", "sample", Json::object(), "synth",
                                      {{"asset", sound.info.id}, {"startFrame", 1}, {"endFrame", 5},
                                       {"loopStart", 2}, {"loopEnd", 4}, {"mode", mode}, {"rootNote", 69}}),
                                 node("send", "group.output", Json::object(), "synth", {{"port", "audio"}}),
                                 wire("a", "keyboard", "out", "synth", "midi"),
                                 wire("b", "note", "gate", "hit", "gate"),
                                 wire("c", "note", "pitch", "hit", "pitch"),
                                 wire("d", "hit", "out", "send", "in"),
                                 wire("e", "synth", "audio", "master", "audio")}));
            auto& r = *e.renderer();
            Event event;
            event.source = source(e.document(), "keyboard");
            event.data = 0x90 | (pitch << 8) | (100 << 16);
            CHECK(r.enqueue(event));
            event.frame = off;
            event.data = 0x80 | (pitch << 8);
            CHECK(r.enqueue(event));
            event.frame = 12;
            event.data = 0x90 | (81 << 8) | (100 << 16);
            CHECK(r.enqueue(event));
            event.frame = 14;
            event.data = 0x90 | (69 << 8) | (100 << 16);
            CHECK(r.enqueue(event));
            return render(r, frames)[0];
        };
        CHECK(play("loop", 57, 8, 16) == std::vector<float>({.125f, .1875f, .25f, .375f, .5f, .375f, .25f,
              .375f, .5f, .625f, .75f, .375f, .125f, .5f, .125f, .25f}));
        auto gated = play("gated", 69, 1, 5);
        CHECK(gated[2] > .45f && gated[2] < .5f && gated[4] == 0);
    });
    test("instrument owns eight independent sample cursors through note-off", [&] {
        auto sample = make_sample(48000, 2, std::vector<float>(32, .125f));
        Engine e;
        e.register_sample(sample);
        edit(e, Json::array({node("keyboard", "midi.input"),
                             node("synth", "instrument", Json::object(), "root", {{"voices", 8}}),
                             node("note", "note", Json::object(), "synth"),
                             node("hit", "sample", Json::object(), "synth", {{"asset", sample.info.id}}),
                             node("send", "group.output", Json::object(), "synth", {{"port", "audio"}}),
                             wire("a", "keyboard", "out", "synth", "midi"),
                             wire("b", "note", "gate", "hit", "gate"), wire("c", "hit", "out", "send", "in"),
                             wire("d", "synth", "audio", "master", "audio")}));
        CHECK(call(e, "plan")["result"]["sampleCount"] == 1);
        auto& r = *e.renderer();
        for (unsigned i = 0; i < 8; ++i) {
            Event note;
            note.source = source(e.document(), "keyboard");
            note.frame = i;
            note.data = 0x90 | ((60 + i) << 8) | (100 << 16);
            CHECK(r.enqueue(note));
            note.frame++;
            note.data = 0x80 | ((60 + i) << 8);
            CHECK(r.enqueue(note));
        }
        const auto y = render(r, 32);
        CHECK(y[0] == y[1]);
        for (int i = 0; i < 32; ++i)
            CHECK(y[0][i] == .125f * std::clamp(std::min(i + 1, 23 - i), 0, 8));
    });
}
