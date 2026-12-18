void wavetable_tests() {
    auto wave_doc = [](Json frames, float frequency = 100, float position = 0) {
        return document(Json::array({node("osc", "oscillator.wavetable", {{"frequency", {frequency}}, {"position", {position}}}, "root", {{"frames", frames}}),
                                     wire("out", "osc", "out", "master", "audio")}));
    };
    HarmonicFrame sine{}; sine[0] = 32767;
    HarmonicFrame second{}; second[1] = -32767;
    test("wavetable sine, signed harmonics and frame interpolation match additive synthesis", [&] {
        for (float rate : {8000.f, 44100.f, 48000.f, 96000.f})
            for (float frequency : {-100.f, 100.f})
                for (float position : {0.f, .25f, 1.f}) {
                    auto r = std::make_unique<Renderer>();
                    r->submit(std::make_unique<PreparedPlan>(compile(wave_doc({sine, second}, frequency, position), rate)));
                    const auto y = render(*r, 1024)[0];
                    double phase = 0;
                    for (auto value : y) {
                        const auto expected = (1 - position) * std::sin(tau * phase) - position * std::sin(2 * tau * phase);
                        CHECK(std::abs(value - expected) < 6e-6);
                        phase += float(frequency / rate); phase -= std::floor(phase);
                    }
                }
    });
    test("wavetable high partials disappear before folding and pitch bands join continuously", [&] {
        HarmonicFrame high{}; high[31] = 32767;
        for (float frequency : {800.f, 1600.f, 3200.f, 6400.f, 12800.f}) {
            const auto y = render(*renderer(wave_doc({high}, frequency)), 1024)[0];
            CHECK(std::all_of(y.begin(), y.end(), [](float x) { return x == 0; }));
        }
        HarmonicFrame rich{}; for (int i = 0; i < 32; ++i) rich[i] = int16_t(32767 / (i + 1));
        for (float frequency : {675.f, 1350.f, 2700.f, 5400.f, 10800.f}) {
            const auto a = render(*renderer(wave_doc({rich}, frequency - .001f)), 128)[0];
            const auto b = render(*renderer(wave_doc({rich}, frequency + .001f)), 128)[0];
            for (size_t i = 0; i < a.size(); ++i) CHECK(std::abs(a[i] - b[i]) < .0001f);
        }
        const auto silent = render(*renderer(wave_doc({HarmonicFrame{}}, 440)), 128)[0];
        CHECK(std::all_of(silent.begin(), silent.end(), [](float x) { return x == 0; }));
    });
    test("wavetable banks deduplicate stereo operators and serialize eight frames in 512 bytes", [&] {
        std::vector<HarmonicFrame> frames(8, sine); frames[7] = second;
        auto d = wave_doc(frames);
        d.nodes.at("osc").parameters["frequency"] = {200, 201};
        auto plan = compile(d);
        CHECK(plan.wavetables.size() == 1);
        CHECK(std::count_if(plan.root.ops.begin(), plan.root.ops.end(), [](const auto& op) { return op.kernel == Kernel::wavetable; }) == 2);
        const auto bytes = encode_plan(plan);
        auto decoded = decode_plan(bytes);
        CHECK(decoded.wavetables == plan.wavetables);
        decoded.wavetables.clear();
        CHECK(bytes.size() - encode_plan(decoded).size() == 512 + 4);
        PreparedPlan prepared(plan);
        CHECK(prepared.wavetable_banks.size() == 1);
        CHECK(prepared.wavetable_banks[0].samples.size() * sizeof(float) == 393408);
        // v12 and earlier documents without banks remain readable.
        PlanSpec empty; auto old = encode_plan(empty); old.resize(old.size() - 8); old[4] = 12;
        CHECK(decode_plan(old).wavetables.empty());
    });
    test("wavetable validation rejects malformed descriptions and plan references", [&] {
        for (const auto& frames : {Json::array(), Json(std::vector<HarmonicFrame>(9)), Json{{1, 2}}, Json("wrong")}) {
            bool rejected = false; try { (void)wave_doc(frames); } catch (...) { rejected = true; } CHECK(rejected);
        }
        for (const Json value : {Json(32768), Json(-32768), Json(.5), Json("1")}) {
            Json frames = {sine}; frames[0][3] = value;
            bool rejected = false; try { (void)wave_doc(frames); } catch (...) { rejected = true; } CHECK(rejected);
        }
        auto p = compile(wave_doc({sine}));
        for (auto& op : p.root.ops) if (op.kernel == Kernel::wavetable) op.arg = 1;
        bool rejected = false; try { PreparedPlan invalid(p); } catch (...) { rejected = true; } CHECK(rejected);
        p = compile(wave_doc({sine})); p.wavetables[0].frames.clear();
        rejected = false; try { PreparedPlan invalid(p); } catch (...) { rejected = true; } CHECK(rejected);
        auto bytes = encode_plan(compile(wave_doc({sine}))); bytes.pop_back();
        rejected = false; try { (void)decode_plan(bytes); } catch (...) { rejected = true; } CHECK(rejected);
    });
    test("wavetable callbacks and plan swaps preserve phase without audio-thread allocation", [&] {
        auto d = wave_doc({sine, second}, 217, .37f);
        auto a = renderer(d), b = renderer(d);
        const auto expected = render(*a, 2048)[0];
        for (unsigned pos = 0; pos < 2048;) {
            const auto count = std::min(17u, 2048 - pos);
            const auto y = render(*b, count)[0];
            CHECK(std::equal(y.begin(), y.end(), expected.begin() + pos)); pos += count;
        }
        ++d.revision; b->submit(std::make_unique<PreparedPlan>(decode_plan(encode_plan(compile(d)))));
        CHECK(render(*a, 256) == render(*b, 256)); b->collect();
        // Changing harmonics rebuilds shared tables but retains oscillator phase.
        d.nodes.at("osc").data["frames"] = {second, sine}; ++d.revision;
        b->submit(std::make_unique<PreparedPlan>(compile(d)));
        auto fresh = renderer(d); (void)render(*fresh, 2304);
        CHECK(render(*fresh, 256) == render(*b, 256)); b->collect();
    });
    auto envelope_doc = [](bool curved, float curve) {
        Json settings = {{"attack", {8.f / 48000}}, {"decay", {8.f / 48000}}, {"sustain", {.25}}, {"release", {8.f / 48000}}};
        if (curved) for (const auto* port : {"attackCurve", "decayCurve", "releaseCurve"}) settings[port] = {curve};
        return document(Json::array({node("input", "audio.input", Json::object(), "root", {{"channels", 1}}),
            node("env", curved ? "adsr.curved" : "adsr", settings), wire("gate", "input", "out", "env", "gate"), wire("out", "env", "out", "master", "audio")}));
    };
    test("curved ADSR retains linear behavior at zero and exact stage durations at every curve", [&] {
        std::vector<float> gates(32); std::fill_n(gates.begin(), 20, 1.f);
        const auto linear = render_input(*renderer(envelope_doc(false, 0)), gates);
        CHECK(linear == render_input(*renderer(envelope_doc(true, 0)), gates));
        for (float curve : {-1.f, -.5f, .5f, 1.f}) {
            auto y = render_input(*renderer(envelope_doc(true, curve)), gates);
            CHECK(y[7] == 1 && y[15] == .25f && y[19] == .25f && y[27] == 0);
            CHECK((curve < 0) == (y[3] > linear[3]));
            CHECK((curve < 0) == (y[11] < linear[11]));
            CHECK((curve < 0) == (y[23] < linear[23]));
            for (unsigned i = 1; i < 8; ++i) CHECK(y[i] >= y[i - 1]);
            for (unsigned i = 9; i < 16; ++i) CHECK(y[i] <= y[i - 1]);
        }
        auto d = envelope_doc(true, 1);
        for (const auto* port : {"attack", "decay", "release"}) d.nodes.at("env").parameters[port] = {0};
        const auto y = render_input(*renderer(d), {1, 1, 0, 0});
        CHECK(y == std::vector<float>({.25f, .25f, 0, 0}));
    });
    test("curved ADSR retriggers from the current level and retains voice release tails", [&] {
        auto r = renderer(envelope_doc(true, -.6f));
        auto first = render_input(*r, {1, 1, 1, 0});
        auto second = render_input(*r, {1});
        const float progress = (1 + .57f) * .125f / (1 - .57f + 2 * .57f * .125f);
        CHECK(std::abs(second[0] - (first.back() + (1 - first.back()) * progress)) < 1e-6);
        auto d = document(instrument()); d.nodes.at("env").type = "adsr.curved";
        d.nodes.at("env").parameters["release"] = {.1};
        d.nodes.at("osc").type = "oscillator.wavetable";
        r = renderer(d);
        Event on; on.source = source(d, "keyboard"); on.data = 0x90 | (60 << 8) | (100 << 16); CHECK(r->enqueue(on));
        (void)render(*r, 2000);
        on.frame = 2000; on.data = 0x80 | (60 << 8); CHECK(r->enqueue(on));
        const auto tail = render(*r, 6000)[0];
        CHECK(std::any_of(tail.begin(), tail.begin() + 4000, [](float x) { return std::abs(x) > .001f; }));
        CHECK(std::all_of(tail.begin() + 5000, tail.end(), [](float x) { return x == 0; }));
    });
}
