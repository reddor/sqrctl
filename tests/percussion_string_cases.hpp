void percussion_string_tests() {
    auto source_doc = [](const char* type, Json parameters = Json::object(), Json data = Json::object()) {
        return document(Json::array({node("source", type, parameters, "root", data), wire("out", "source", "out", "master", "audio")}));
    };
    auto hit_doc = [] {
        return document(Json::array({node("input", "audio.input", Json::object(), "root", {{"channels", 1}}),
            node("env", "envelope.percussive", {{"attack", {4.f / 48000}}, {"decay", {8.f / 48000}}, {"decayCurve", {0}}}),
            wire("trigger", "input", "out", "env", "trigger"), wire("out", "env", "out", "master", "audio")}));
    };
    test("colored noise is seeded, bounded and has distinct spectral slopes", [&] {
        const auto white = render(*renderer(source_doc("noise")), 32768)[0];
        CHECK(white == render(*renderer(source_doc("noise.color")), 32768)[0]);
        for (const auto* color : {"white", "pink", "brown", "blue"}) {
            auto d = source_doc("noise.color", Json::object(), {{"color", color}});
            auto a = renderer(d), b = renderer(d);
            const auto y = render(*a, 32768)[0];
            for (unsigned pos = 0; pos < y.size();) {
                const auto n = std::min(23u, unsigned(y.size()) - pos); auto chunk = render(*b, n)[0];
                CHECK(std::equal(chunk.begin(), chunk.end(), y.begin() + pos)); pos += n;
            }
            double energy = 0, difference = 0, mean = 0;
            for (unsigned i = 1; i < y.size(); ++i) {
                CHECK(std::isfinite(y[i]) && std::abs(y[i]) <= 1);
                energy += y[i] * y[i]; difference += std::pow(y[i] - y[i - 1], 2); mean += y[i];
            }
            CHECK(energy > 1 && std::abs(mean / y.size()) < .08);
            const auto roughness = difference / energy;
            if (std::string(color) == "white") CHECK(roughness > 1.9 && roughness < 2.1);
            if (std::string(color) == "pink") CHECK(roughness > .2 && roughness < .9);
            if (std::string(color) == "brown") CHECK(roughness < .02);
            if (std::string(color) == "blue") CHECK(roughness > 2.1 && roughness < 3);
        }
        bool rejected = false; try { (void)source_doc("noise.color", Json::object(), {{"color", "purple"}}); } catch (...) { rejected = true; } CHECK(rejected);
    });
    test("dust has the requested event density with bipolar zero-mean amplitudes", [&] {
        auto d = source_doc("noise.dust", {{"density", {4800}}});
        auto a = renderer(d), b = renderer(d); const auto y = render(*a, 96000)[0];
        CHECK(y == render(*b, 96000)[0]);
        unsigned count = 0; double sum = 0;
        for (auto x : y) { CHECK(std::abs(x) <= 1); count += x != 0; sum += x; }
        CHECK(count > 9200 && count < 10000); CHECK(std::abs(sum / count) < .025);
        const auto silent = render(*renderer(source_doc("noise.dust", {{"density", {0}}})), 100)[0];
        CHECK(std::all_of(silent.begin(), silent.end(), [](float x) { return x == 0; }));
    });
    test("percussion envelopes complete short triggers with exact latched timing", [&] {
        auto d = hit_doc(); std::vector<float> trigger(20); trigger[0] = 1;
        const auto y = render_input(*renderer(d), trigger);
        CHECK(y == render_input(*renderer(d), std::vector<float>(20, 1)));
        CHECK(y[0] == .25f && y[3] == 1 && y[7] == .5f && y[11] == 0);
        auto r = renderer(d); CHECK(render_input(*r, {1})[0] == .25f);
        d.nodes.at("env").parameters["decay"] = {1}; ++d.revision;
        r->submit(std::make_unique<PreparedPlan>(compile(d)));
        const auto rest = render_input(*r, std::vector<float>(19));
        CHECK(std::equal(rest.begin(), rest.end(), y.begin() + 1)); r->collect();
        d = hit_doc(); r = renderer(d); auto first = render_input(*r, {1, 0, 0, 0, 0, 0});
        const auto again = render_input(*r, {1}); CHECK(again[0] == first.back() + (1 - first.back()) * .25f);
        d.nodes.at("env").parameters["attack"] = {0}; d.nodes.at("env").parameters["decay"] = {0};
        CHECK(render_input(*renderer(d), {1, 0}) == std::vector<float>({0, 0}));
    });
    test("one-shot voices survive note-off and preserve seeded histories through serialization", [] {
        auto d = document(instrument()); d.nodes.at("env").type = "envelope.percussive";
        d.nodes.at("env").parameters = {{"attack", {0}}, {"decay", {.1}}};
        d.edges.at("c").input = "trigger";
        d.nodes.at("osc").type = "noise.color"; d.nodes.at("osc").parameters = {{"amplitude", {.2}}};
        d.nodes.at("osc").data = {{"color", "pink"}}; d.edges.erase("b");
        auto a = renderer(d), b = std::make_unique<Renderer>(true, 1);
        b->submit(std::make_unique<PreparedPlan>(decode_plan(encode_plan(compile(d)))));
        Event on; on.source = source(d, "keyboard"); on.data = 0x90 | (60 << 8) | (100 << 16);
        CHECK(a->enqueue(on) && b->enqueue(on));
        on.frame = 1; on.data = 0x80 | (60 << 8); CHECK(a->enqueue(on) && b->enqueue(on));
        auto y = render(*a, 6000); CHECK(y == render(*b, 6000));
        CHECK(std::any_of(y[0].begin() + 100, y[0].begin() + 4000, [](float x) { return std::abs(x) > .001; }));
        CHECK(std::all_of(y[0].begin() + 5000, y[0].end(), [](float x) { return x == 0; }));
    });
    auto string_doc = [&](float stiffness, float frequency, float pickup = .22f) {
        return document(Json::array({node("input", "audio.input", Json::object(), "root", {{"channels", 1}}),
            node("string", "resonator.string.stiff", {{"frequency", {frequency}}, {"stiffness", {stiffness}}, {"pickup", {pickup}}, {"brightness", {1}}, {"decay", {3}}, {"pluck", {0}}}),
            wire("excite", "input", "out", "string", "excitation"), wire("out", "string", "out", "master", "audio")}));
    };
    auto projection = [](const std::vector<float>& y, double frequency, double rate) {
        std::complex<double> sum{};
        for (size_t i = 0; i < y.size(); ++i) sum += double(y[i]) * std::polar(1.0, -tau * frequency * i / rate);
        return std::abs(sum);
    };
    test("stiff strings preserve fundamental tuning across rates and stiffness settings", [&] {
        for (float rate : {8000.f, 44100.f, 48000.f, 96000.f}) for (float stiff : {0.f, 1.f}) {
            auto r = std::make_unique<Renderer>(); r->submit(std::make_unique<PreparedPlan>(compile(string_doc(stiff, 400), rate)));
            std::vector<float> impulse(size_t(rate / 3)); impulse[0] = .2f;
            const auto y = render_input(*r, impulse);
            CHECK(projection(y, 400, rate) > 2 * projection(y, 390, rate));
            CHECK(projection(y, 400, rate) > 2 * projection(y, 410, rate));
        }
    });
    test("stiffness stretches upper string modes and pickup rejects even harmonics", [&] {
        std::vector<float> impulse(24000); impulse[0] = .2f;
        const auto plain = render_input(*renderer(string_doc(0, 800, .5)), impulse);
        const auto stiff = render_input(*renderer(string_doc(1, 800)), impulse);
        CHECK(projection(plain, 1600, 48000) < .02 * projection(plain, 800, 48000));
        double peak = 0, peak_hz = 0;
        for (double hz = 1600; hz <= 1900; hz += 2) {
            const auto level = projection(stiff, hz, 48000); if (level > peak) { peak = level; peak_hz = hz; }
        }
        CHECK(peak_hz > 1610 && peak_hz < 1850);
        CHECK(peak > 3 * projection(stiff, 1600, 48000));
    });
    test("stiff string history survives callbacks and edits and extreme excitation stays bounded", [&] {
        auto d = string_doc(.6, 220); auto a = renderer(d), b = renderer(d);
        std::vector<float> impulse(5000); impulse[0] = .5f;
        const auto expected = render_input(*a, impulse);
        for (unsigned pos = 0; pos < impulse.size();) {
            const auto n = std::min(19u, unsigned(impulse.size()) - pos);
            const auto y = render_input(*b, std::vector<float>(impulse.begin() + pos, impulse.begin() + pos + n));
            CHECK(std::equal(y.begin(), y.end(), expected.begin() + pos)); pos += n;
        }
        ++d.revision; b->submit(std::make_unique<PreparedPlan>(decode_plan(encode_plan(compile(d)))));
        CHECK(render_input(*a, std::vector<float>(2000)) == render_input(*b, std::vector<float>(2000))); b->collect();
        const auto y = render_input(*b, std::vector<float>(5000, 100));
        CHECK(std::all_of(y.begin(), y.end(), [](float x) { return std::isfinite(x) && std::abs(x) <= 4; }));
    });
}
