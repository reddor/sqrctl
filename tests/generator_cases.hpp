// Source tests run in the same native/WASM allocation-guarded harness as effects.
void generator_tests() {
    auto source_doc = [](const std::string& type, Json params = Json::object(), Json data = Json::object()) {
        return document(Json::array({node("source", type, params, "root", data),
                                     wire("output", "source", "out", "master", "audio")}));
    };
    auto modal_doc = [](Json params, unsigned modes) {
        return document(Json::array({node("input", "audio.input", Json::object(), "root", {{"channels", 1}}),
                                     node("modal", "resonator.modal", params, "root", {{"modes", modes}}),
                                     wire("excite", "input", "out", "modal", "excitation"),
                                     wire("output", "modal", "out", "master", "audio")}));
    };
    test("phase oscillator preserves sine and wraps positive/negative phase in cycles", [&] {
        for (float sr : {8000.0f, 44100.0f, 48000.0f, 96000.0f}) {
            auto a = std::make_unique<Renderer>(), b = std::make_unique<Renderer>();
            a->submit(std::make_unique<PreparedPlan>(compile(source_doc("oscillator", {{"frequency", {731.25}}}), sr)));
            b->submit(std::make_unique<PreparedPlan>(compile(source_doc("oscillator.phase", {{"frequency", {731.25}}}), sr)));
            CHECK(render(*a, 4096) == render(*b, 4096));
        }
        for (float phase : {-.75f, .25f, 12.25f, -1000.75f}) {
            auto d = source_doc("oscillator.phase", {{"frequency", {0}}, {"phase", {phase}}});
            CHECK(std::abs(render(*renderer(d), 1)[0][0] - 1) < 1e-7);
        }
    });
    test("phase feedback is local, amplitude-independent and callback-independent", [&] {
        auto d = source_doc("oscillator.phase", {{"frequency", {317}}, {"feedback", {.12}}, {"phase", {.13}}});
        auto a = renderer(d), b = renderer(d);
        auto expected = render(*a, 3000)[0];
        for (unsigned pos = 0; pos < expected.size();) {
            const auto count = std::min(17u, unsigned(expected.size()) - pos);
            auto chunk = render(*b, count)[0];
            CHECK(std::equal(chunk.begin(), chunk.end(), expected.begin() + pos));
            pos += count;
        }
        d.nodes.at("source").parameters["amplitude"] = {.25};
        auto quiet = render(*renderer(d), 3000)[0];
        for (unsigned i = 0; i < quiet.size(); ++i) CHECK(quiet[i] == .25f * expected[i]);
        // Independent recurrence also distinguishes local feedback from a graph delay.
        double phase = 0; float last = 0, previous = 0;
        for (unsigned i = 0; i < 100; ++i) {
            const float value = float(std::sin(tau * (phase + .13f + .12f * .5f * (last + previous))));
            CHECK(std::abs(value - expected[i]) < 2e-6);
            previous = last; last = value; phase += float(317.0f / 48000);
        }
    });
    test("morph endpoints reproduce saw/pulse and triangle suppresses folded harmonics", [&] {
        constexpr unsigned count = 4096, bin = 389;
        for (float shape : {0.0f, .5f, 1.0f}) {
            auto d = source_doc("oscillator.morph", {{"frequency", {48000.0f * bin / count}}, {"shape", {shape}}});
            auto y = render(*renderer(d), count)[0];
            if (shape > 0) {
                auto ref = source_doc(shape == .5f ? "oscillator" : "pulse", {{"frequency", {48000.0f * bin / count}}}, shape == .5f ? Json{{"wave", "saw"}} : Json::object());
                auto expected = render(*renderer(ref), count)[0];
                for (unsigned i = 0; i < count; ++i) CHECK(std::abs(y[i] - expected[i]) < 2e-7);
            } else {
                std::vector<float> naive(count);
                for (unsigned i = 0; i < count; ++i) naive[i] = 1 - 4 * std::abs(float((i * bin) % count) / count - .5f);
                const auto ratio = alias_energy(y, bin) / alias_energy(naive, bin);
                std::cout << "  triangle folded-energy ratio " << ratio << '\n';
                CHECK(ratio < .15);
            }
        }
    });
    test("burst duration is latched, note-off does not choke it, and held gate does not repeat", [] {
        auto d = document(Json::array({node("input", "audio.input", Json::object(), "root", {{"channels", 1}}),
                                      node("burst", "exciter.burst", {{"duration", {8.0f / 48000}}}),
                                      wire("gate", "input", "out", "burst", "gate"),
                                      wire("out", "burst", "out", "master", "audio")}));
        auto a = renderer(d), b = renderer(d);
        std::vector<float> gates(32, 1), short_gate(32); short_gate[0] = 1;
        auto long_hit = render_input(*a, gates), short_hit = render_input(*b, short_gate);
        CHECK(long_hit == short_hit);
        CHECK(std::any_of(long_hit.begin(), long_hit.begin() + 8, [](float x) { return std::abs(x) > .001f; }));
        CHECK(std::all_of(long_hit.begin() + 8, long_hit.end(), [](float x) { return x == 0; }));
        CHECK(render_input(*renderer(d), gates) == long_hit);
        auto next = render_input(*b, short_gate);
        CHECK(next != short_hit);
        d.nodes.at("burst").parameters["duration"] = {0};
        auto impulse = render_input(*renderer(d), gates);
        CHECK(impulse[0] != 0 && impulse[1] == 0);
    });
    test("modal fundamental tuning and RT60 match a damped sinusoid at multiple rates", [&] {
        for (float sr : {8000.0f, 44100.0f, 48000.0f, 96000.0f}) {
            auto d = modal_doc({{"frequency", {400}}, {"decay", {.4}}}, 1);
            auto r = std::make_unique<Renderer>();
            r->submit(std::make_unique<PreparedPlan>(compile(d, sr)));
            std::vector<float> impulse(size_t(sr * .5f)); impulse[0] = 1;
            const auto y = render_input(*r, impulse);
            double error = 0;
            for (unsigned i = 0; i < y.size(); ++i) {
                const auto expected = std::exp(-6.907755 * i / (.4 * sr)) * std::sin(tau * 400 * i / sr);
                error = std::max(error, std::abs(y[i] - expected));
            }
            CHECK(error < .0002);
        }
    });
    test("modal bank rejects modes above Nyquist and remains silent without excitation", [&] {
        auto d = modal_doc({{"frequency", {21600}}, {"brightness", {1}}, {"damping", {0}}, {"structure", {0}}}, 16);
        auto r = renderer(d);
        CHECK(render(*r, 100)[0] == std::vector<float>(100));
        std::vector<float> impulse(4096); impulse[0] = 1;
        auto y = render_input(*r, impulse);
        d.nodes.at("modal").data["modes"] = 1;
        auto first = render_input(*renderer(d), impulse);
        for (unsigned i = 0; i < y.size(); ++i) CHECK(std::abs(16 * y[i] - first[i]) < 1e-6);
    });
    test("modal history survives unrelated edits and parameter changes with no allocations", [&] {
        auto d = modal_doc({{"frequency", {237}}, {"decay", {1.2}}}, 8);
        auto a = renderer(d), b = renderer(d);
        std::vector<float> impulse(333); impulse[0] = 1;
        CHECK(render_input(*a, impulse) == render_input(*b, impulse));
        d.apply(Json::array({node("unused", "constant")}), "test");
        b->submit(std::make_unique<PreparedPlan>(compile(d, 48000)));
        CHECK(render(*a, 4000) == render(*b, 4000));
        for (float structure : {0.0f, 1.0f}) {
            d.nodes.at("modal").parameters["structure"] = {structure};
            b->submit(std::make_unique<PreparedPlan>(compile(d, 48000)));
            auto y = render(*b, 1000)[0];
            CHECK(std::all_of(y.begin(), y.end(), [](float x) { return std::isfinite(x) && std::abs(x) < 1; }));
            CHECK(std::any_of(y.begin(), y.end(), [](float x) { return std::abs(x) > 1e-5; }));
        }
    });
    test("modal structure moves upper resonances away from integer harmonics", [&] {
        std::vector<float> impulse(9600); impulse[0] = 1;
        auto projection = [](const std::vector<float>& y, double frequency) {
            std::complex<double> sum{};
            for (size_t i = 0; i < y.size(); ++i) sum += double(y[i]) * std::polar(1.0, -tau * frequency * i / 48000);
            return std::abs(sum) / y.size();
        };
        auto harmonic = render_input(*renderer(modal_doc({{"frequency", {500}}, {"structure", {0}}, {"brightness", {1}}, {"damping", {0}}}, 2)), impulse);
        auto stretched = render_input(*renderer(modal_doc({{"frequency", {500}}, {"structure", {1}}, {"brightness", {1}}, {"damping", {0}}}, 2)), impulse);
        CHECK(projection(harmonic, 1000) > .15);
        CHECK(projection(stretched, 1000) < .01);
        CHECK(projection(stretched, 1000 * std::sqrt(2.5)) > .15);
    });
    test("generator voices keep modal tails, reset stolen voices and preserve histories across edits", [] {
        auto d = document(instrument());
        d.nodes.at("synth").data["voices"] = 1;
        d.nodes.at("osc").type = "oscillator.phase";
        d.nodes.at("osc").parameters["feedback"] = {.12};
        d.apply(Json::array({node("burst", "exciter.burst", Json::object(), "synth"),
                            node("modal", "resonator.modal", {{"decay", {4}}}, "synth"),
                            wire("burst-gate", "note", "gate", "burst", "gate"),
                            wire("modal-pitch", "note", "pitch", "modal", "frequency"),
                            wire("excite", "burst", "out", "modal", "excitation"),
                            wire("ring", "modal", "out", "send", "in")}), "test");
        auto a = renderer(d), b = std::make_unique<Renderer>(true, 1);
        b->submit(std::make_unique<PreparedPlan>(decode_plan(encode_plan(compile(d)))));
        Event on; on.source = source(d, "keyboard"); on.data = 0x90 | (60 << 8) | (100 << 16);
        CHECK(a->enqueue(on) && b->enqueue(on));
        Event off = on; off.frame = 100; off.data = 0x80 | (60 << 8);
        CHECK(a->enqueue(off) && b->enqueue(off));
        CHECK(render(*a, 12000) == render(*b, 12000));
        d.revision++;
        b->submit(std::make_unique<PreparedPlan>(decode_plan(encode_plan(compile(d)))));
        auto tail = render(*a, 2400);
        CHECK(tail == render(*b, 2400));
        CHECK(std::any_of(tail[0].begin(), tail[0].end(), [](float x) { return std::abs(x) > .001; }));
        // The tail occupies the sole voice, so the next note steals and resets it.
        on.frame = 14400; on.data = 0x90 | (67 << 8) | (100 << 16);
        CHECK(a->enqueue(on) && b->enqueue(on));
        CHECK(render(*a, 3000) == render(*b, 3000));
        CHECK(a->dropped_events() == 0 && b->dropped_events() == 0);
    });
    test("modal mode counts are validated in documents and serialized plans", [&] {
        for (const Json modes : {Json(0), Json(17), Json(2.5), Json("8")}) {
            bool rejected = false;
            try { (void)source_doc("resonator.modal", Json::object(), {{"modes", modes}}); } catch (const Error&) { rejected = true; }
            CHECK(rejected);
        }
        auto plan = compile(source_doc("resonator.modal"));
        for (auto& op : plan.root.ops) if (op.kernel == Kernel::modal_resonator) op.arg = 17;
        bool rejected = false;
        try { PreparedPlan invalid(plan); } catch (const std::exception&) { rejected = true; }
        CHECK(rejected);
    });
}
