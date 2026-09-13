void effects_tests() {
    auto effect = [](const std::string& type, Json parameters = Json::object(), Json data = Json::object()) {
        return document(Json::array({node("input", "audio.input", Json::object(), "root", {{"channels", 1}}),
                                     node("effect", type, parameters, "root", data),
                                     node("out", "audio.output"), wire("a", "input", "out", "effect", "in"),
                                     wire("b", "effect", "out", "out", "in")}));
    };
    test("fractional delay splits an impulse without integer pitch quantization", [&] {
        auto d = effect("delay", {{"seconds", {10.5 / 48000}}, {"feedback", {0}}});
        auto r = renderer(d);
        std::vector<float> input(64);
        input[0] = 1;
        auto y = render_input(*r, input);
        CHECK(std::abs(y[10] - .5f) < 1e-5 && std::abs(y[11] - .5f) < 1e-5);
        CHECK(std::abs(std::accumulate(y.begin(), y.end(), 0.0f) - 1) < 1e-5);
    });
    test("delay time changes bend pitch and are callback-size independent", [] {
        auto d = document(
            Json::array({node("osc", "oscillator", {{"frequency", {440}}}),
                         node("time", "automation", Json::object(), "root",
                              {{"length", 2},
                               {"loop", false},
                               {"interpolation", "hold"},
                               {"points", {point(0, {.02}), point(.4, {.04})}}}),
                         node("delay", "delay", {{"feedback", {0}}}), node("out", "audio.output"),
                         wire("a", "osc", "out", "delay", "in"), wire("b", "time", "out", "delay", "seconds"),
                         wire("c", "delay", "out", "out", "in")}));
        auto a = renderer(d), b = renderer(d);
        start(*a);
        start(*b);
        auto y = render(*a, 48000, 1)[0];
        for (unsigned pos = 0; pos < y.size();) {
            const auto count = std::min(17u, unsigned(y.size()) - pos);
            auto part = render(*b, count, 1)[0];
            for (unsigned i = 0; i < count; ++i)
                CHECK(part[i] == y[pos + i]);
            pos += count;
        }
        auto crossings = [&](unsigned from, unsigned to) {
            unsigned n = 0;
            for (unsigned i = from + 1; i < to; ++i)
                n += y[i - 1] <= 0 && y[i] > 0;
            return n;
        };
        CHECK(crossings(9600, 12000) < crossings(4800, 7200) - 3);
        CHECK(std::abs(int(crossings(40000, 42400)) - 22) <= 1);
    });
    test("dynamics curve and linked compressor have calibrated gain", [] {
        auto d =
            document(Json::array({node("value", "constant", {{"value", {2, .5}}}),
                                  node("comp", "compressor",
                                       {{"threshold", {-6}}, {"ratio", {4}}, {"knee", {0}}, {"attack", {0}}}),
                                  node("out", "audio.output"), wire("a", "value", "out", "comp", "in"),
                                  wire("b", "comp", "out", "out", "in")}));
        const auto y = render(*renderer(d), 10);
        const float gain = std::pow(10.0f, ((20 * std::log10(2.0f) + 6) * -.75f) / 20);
        CHECK(std::abs(y[0][9] - 2 * gain) < 1e-5);
        CHECK(y[0][9] == y[1][9] * 4);
        d.apply(Json::array({node("side", "constant", {{"value", {0}}}),
                             wire("side", "side", "out", "comp", "sidechain")}),
                "test");
        CHECK(render(*renderer(d), 1)[0][0] == 2);
    });
    test("limiter honors sample ceiling and lookahead with linked stereo", [] {
        auto d =
            document(Json::array({node("in", "audio.input"), node("limit", "limiter", {{"ceiling", {-1}}}),
                                  node("out", "audio.output"), wire("a", "in", "out", "limit", "in"),
                                  wire("b", "limit", "out", "out", "in")}));
        auto r = renderer(d);
        std::vector<float> left(4096), right(4096), a(4096), b(4096);
        for (unsigned i = 0; i < 3000; ++i) {
            left[i] = (i % 97 == 0 ? 8 : 2) * std::sin(float(i) * .13f);
            right[i] = left[i] * .25f;
        }
        const float* ins[]{left.data(), right.data()};
        float* outs[]{a.data(), b.data()};
        guard_audio = true;
        r->process(ins, 2, outs, 2, 4096);
        guard_audio = false;
        CHECK(audio_allocations == 0);
        const float ceiling = std::pow(10.0f, -.05f);
        for (unsigned i = 0; i < 4096; ++i) {
            CHECK(std::abs(a[i]) <= ceiling + 1e-6);
            CHECK(std::abs(a[i] - 4 * b[i]) < 1e-6);
            if (i < 240)
                CHECK(a[i] == 0);
        }
        CHECK(std::abs(a[241]) > .01);
    });
    test("follower time constants and DC rejection", [&] {
        auto d = effect("envelope.follow", {{"attack", {.01}}, {"release", {.02}}});
        auto r = renderer(d);
        auto rise = render_input(*r, std::vector<float>(480, 1));
        CHECK(std::abs(rise.back() - (1 - std::exp(-1.0f))) < 1e-4);
        auto fall = render_input(*r, std::vector<float>(960, 0));
        CHECK(std::abs(fall.back() - rise.back() * std::exp(-1.0f)) < 1e-4);
        auto dc = renderer(effect("dc.block"));
        auto y = render_input(*dc, std::vector<float>(48000, 1));
        CHECK(std::abs(y.back()) < 1e-6);
    });
    test("RMS detection, dB conversions and slew preserve their units", [&] {
        auto r =
            renderer(effect("envelope.follow", {{"attack", {.05}}, {"release", {.05}}}, {{"mode", "rms"}}));
        std::vector<float> input(48000);
        for (unsigned i = 0; i < input.size(); ++i)
            input[i] = std::sin(float(tau * 1000 * i / 48000));
        CHECK(std::abs(render_input(*r, input).back() - std::sqrt(.5f)) < .002);
        auto db = renderer(effect("amplitude.toDb"));
        CHECK(render_input(*db, {0})[0] == -120);
        auto linear = renderer(effect("db.toAmplitude"));
        CHECK(std::abs(render_input(*linear, {-6})[0] - .501187f) < 1e-5);
        auto slew = renderer(effect("slew", {{"rise", {0}}, {"fall", {.01}}}));
        CHECK(render_input(*slew, {1})[0] == 1);
        CHECK(std::abs(render_input(*slew, std::vector<float>(480, 0)).back() - std::exp(-1.0f)) < 1e-4);
    });
    test("lookahead spreads limiting gain changes before the peak arrives", [&] {
        auto d = effect("limiter");
        d.edges.at("b").output = "gain";
        auto r = renderer(d);
        std::vector<float> input(1800, .1f);
        input[1000] = 4;
        auto y = render_input(*r, input);
        CHECK(y[999] == 1 && y[1000] > .99);
        for (unsigned i = 1000; i < 1240; ++i)
            CHECK(std::abs(y[i] - y[i - 1]) < .004);
        CHECK(y[1240] <= std::pow(10.0f, -.05f) / 4 + 1e-6);
    });
    test("antiderivative saturation reduces folded harmonic energy", [&] {
        constexpr unsigned count = 8192, fundamental = 997;
        std::vector<float> input(count), naive(count);
        for (unsigned i = 0; i < count; ++i) {
            input[i] = 4 * std::sin(float(tau * fundamental * i / count));
            naive[i] = std::tanh(input[i]);
        }
        auto d = effect("saturator", {{"drive", {0}}});
        auto r = renderer(d);
        render_input(*r, input);
        auto y = render_input(*r, input);
        CHECK(alias_energy(y, fundamental) < alias_energy(naive, fundamental) * .8);
    });
    test("reverb tails are finite stereo and decay after an impulse", [&] {
        auto d = effect("reverb", {{"decay", {.5}}, {"mix", {1}}});
        auto r = renderer(d);
        std::vector<float> input(96000), a(96000), b(96000);
        input[0] = 1;
        const float* ins[]{input.data()};
        float* outs[]{a.data(), b.data()};
        guard_audio = true;
        r->process(ins, 1, outs, 2, unsigned(input.size()));
        guard_audio = false;
        CHECK(audio_allocations == 0);
        double early = 0, late = 0, stereo = 0;
        for (unsigned i = 0; i < a.size(); ++i) {
            CHECK(std::isfinite(a[i]) && std::isfinite(b[i]));
            if (i < 24000)
                early += a[i] * a[i];
            if (i > 72000)
                late += a[i] * a[i];
            stereo += std::abs(a[i] - b[i]);
        }
        CHECK(early > .001 && late < early * 1e-6 && stereo > .01);
    });
    test("string resonator pitch and tails survive note off and plan replacement", [] {
        auto ops = Json::array(
            {node("keys", "midi.input"), node("synth", "instrument", Json::object(), "root", {{"voices", 2}}),
             node("note", "note", Json::object(), "synth"),
             node("string", "resonator.string", {{"decay", {4}}, {"brightness", {.8}}}, "synth"),
             node("send", "group.output", Json::object(), "synth", {{"port", "audio"}}),
             node("out", "audio.output"), wire("a", "keys", "out", "synth", "midi"),
             wire("b", "note", "pitch", "string", "frequency"), wire("c", "note", "gate", "string", "gate"),
             wire("d", "string", "out", "send", "in"), wire("e", "synth", "audio", "out", "in")});
        auto d = document(ops);
        auto a = renderer(d), b = renderer(d);
        Event e;
        e.source = source(d, "keys");
        e.data = 0x90 | (60 << 8) | (100 << 16);
        CHECK(a->enqueue(e) && b->enqueue(e));
        e.frame = 4800;
        e.data = 0x80 | (60 << 8);
        CHECK(a->enqueue(e) && b->enqueue(e));
        CHECK(render(*a, 9600) == render(*b, 9600));
        d.revision++;
        b->submit(std::make_unique<PreparedPlan>(decode_plan(encode_plan(compile(d)))));
        auto y = render(*a, 4800, 1)[0];
        CHECK(y == render(*b, 4800, 1)[0]);
        double energy = 0;
        for (float v : y)
            energy += v * v;
        CHECK(energy > .01);
        double best = -1;
        int lag = 0;
        for (int n = 175; n <= 192; ++n) {
            double correlation = 0;
            for (unsigned i = 0; i < 4000; ++i)
                correlation += y[i] * y[i + n];
            if (correlation > best) {
                best = correlation;
                lag = n;
            }
        }
        CHECK(std::abs(48000.0 / lag - 261.625565) < 2);
    });
}
