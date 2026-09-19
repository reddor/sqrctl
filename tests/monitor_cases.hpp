namespace {
void monitor_tests() {
    test("connection monitors preserve audio and expose stereo, DC and compiled aliases", [] {
        auto ops = basic();
        ops[0]["parameters"]["amplitude"] = {.1, .2};
        ops.push_back(node("dc", "constant", {{"value", {.25}}}));
        ops.push_back(node("sum", "add"));
        ops.push_back(wire("dc-wire", "dc", "out", "sum", "a"));
        ops.push_back(wire("sum-wire", "sum", "out", "out", "in"));
        const auto d = document(ops);
        const auto plan = compile(d);
        auto plain = renderer(d);
        Renderer watched;
        watched.submit(std::make_unique<PreparedPlan>(decode_plan(encode_plan(plan))));
        const Json request = {{"edges", {"a", "dc-wire", "missing"}}, {"scope", "a"}};
        CHECK(monitor_read(&watched, request, "one")["available"] == true);
        const auto actual = render(watched, 12000), expected = render(*plain, 12000);
        CHECK(actual == expected);
        auto result = monitor_read(&watched, request, "one");
        CHECK(result["edges"][0]["channels"] == 2);
        CHECK(result["edges"][0]["peak"].get<float>() > .199f);
        CHECK(std::abs(result["edges"][1]["value"].get<float>() - .25f) < 1e-6);
        CHECK(result["edges"][2]["available"] == false);
        CHECK(result["scope"]["sampleRate"] == 48000);
        CHECK(result["scope"]["samples"].size() == 2);
        CHECK(result["scope"]["samples"][0].size() == 7200);
        // Original full-rate samples, not averaged or amplitude-normalized.
        const auto end = result["frame"].get<std::string>();
        const size_t start = std::stoull(end) - 7200;
        for (size_t i = 0; i < 7200; ++i)
            CHECK(std::abs(result["scope"]["samples"][0][i].get<float>() - actual[0][start + i] + .25f) < 2e-6);
        auto invalid = plan;
        invalid.probes.front().channels = {max_operations};
        bool rejected = false;
        try {
            watched.submit(std::make_unique<PreparedPlan>(invalid));
        } catch (...) {
            rejected = true;
        }
        CHECK(rejected);
    });
    test("scopes retain a full 100 ms window plus trigger headroom at every supported sample rate", [] {
        const auto d = document(basic());
        for (float rate : {8000.f, 44100.f, 48000.f, 96000.f, 192000.f}) {
            auto r = std::make_unique<Renderer>();
            r->submit(std::make_unique<PreparedPlan>(compile(d, rate)));
            const Json request = {{"edges", {"a"}}, {"scope", "a"}};
            monitor_read(r.get(), request, "one");
            render(*r, uint32_t(rate / 4));
            const auto result = monitor_read(r.get(), request, "one");
            CHECK(result["scope"]["sampleRate"] == rate);
            CHECK(result["scope"]["samples"][0].size() == size_t(std::ceil(rate * .15)));
        }
    });
    test("instrument probes inspect the newest sounding voice without changing voice rendering", [] {
        const auto d = document(instrument());
        auto r = renderer(d), plain = renderer(d);
        const Json request = {{"edges", {"b", "c", "d", "g"}}, {"scope", "b"}};
        monitor_read(r.get(), request, "one");
        for (int note : {60, 69}) {
            Event on;
            on.source = source(d, "keyboard");
            on.data = 0x90 | (note << 8) | (100 << 16);
            CHECK(r->enqueue(on));
            CHECK(plain->enqueue(on));
        }
        CHECK(render(*r, 6000) == render(*plain, 6000));
        const auto result = monitor_read(r.get(), request, "one");
        CHECK(result["edges"][0]["voice"] == true);
        CHECK(std::abs(result["edges"][0]["value"].get<float>() - 440) < .01);
        CHECK(result["edges"][1]["peak"] == 1);
        CHECK(result["scope"]["samples"][0].back() == 440);
    });
    test("MIDI connection activity follows filters and transpose and survives slower polling", [] {
        auto d = document(
            Json::array({node("in", "midi.input"),
                         node("up", "midi.transpose", Json::object(), "root", {{"semitones", 12}}),
                         node("filter", "midi.filter", Json::object(), "root", {{"low", 70}, {"high", 80}}),
                         node("out", "midi.output"), wire("a", "in", "out", "up", "in"),
                         wire("b", "up", "out", "filter", "in"), wire("c", "filter", "out", "out", "in")}));
        auto r = renderer(d);
        const Json request = {{"edges", {"a", "b", "c"}}, {"scope", "c"}};
        monitor_read(r.get(), request, "one");
        for (int note : {40, 60}) {
            Event on;
            on.source = source(d, "in");
            on.data = 0x90 | (note << 8) | (100 << 16);
            CHECK(r->enqueue(on));
        }
        render(*r, 9000);
        const auto result = monitor_read(r.get(), request, "one");
        CHECK(result["edges"][0]["events"] == 2);
        CHECK(result["edges"][1]["events"] == 2);
        CHECK(result["edges"][2]["events"] == 1);
        CHECK(((result["edges"][2]["message"].get<uint32_t>() >> 8) & 127) == 72);
        CHECK(result["midi"]["events"].size() == 1);
        CHECK(((result["midi"]["events"][0]["message"].get<uint32_t>() >> 8) & 127) == 72);
        CHECK(result["scope"].is_null());
    });
    test("MIDI scopes retain timestamped chords, short notes, ownership and cleanup between polls", [] {
        const auto d = document(Json::array({node("in", "midi.input"), node("out", "midi.output"), wire("a", "in", "out", "out", "in")}));
        auto r = renderer(d);
        const Json request = {{"edges", {"a"}}, {"scope", "a"}};
        monitor_read(r.get(), request, "one");
        for (int note : {60, 64, 67}) {
            Event e;
            e.frame = 480; e.source = source(d, "in"); e.origin = 42;
            e.data = 0x90 | (note << 8) | (100 << 16); CHECK(r->enqueue(e));
            e.frame = 960; e.data = 0x80 | (note << 8); CHECK(r->enqueue(e));
        }
        render(*r, 9000);
        const auto result = monitor_read(r.get(), request, "one");
        const auto& events = result["midi"]["events"];
        CHECK(events.size() == 6);
        for (size_t i = 0; i < 6; ++i) {
            CHECK(events[i]["sequence"] == i + 1);
            CHECK(events[i]["origin"] == "42");
            CHECK(std::abs(events[i]["time"].get<double>() - (i < 3 ? .01 : .02)) < 1e-6);
        }
        CHECK(monitor_read(r.get(), request, "two")["midi"] == result["midi"]);
        Event panic; panic.kind = EventKind::panic; CHECK(r->enqueue(panic));
        render(*r, 3000);
        const auto stopped = monitor_read(r.get(), request, "one");
        CHECK(stopped["midi"]["events"].back()["message"] == 0);
        CHECK(stopped["midi"]["events"].back()["source"] == "0");
        // Fixed journal capacity and monotonically numbered events make loss detectable.
        for (int i = 0; i < 600; ++i) {
            Event e; e.source = source(d, "in"); e.data = 0xb0 | (1 << 8) | ((i % 128) << 16);
            CHECK(r->enqueue(e));
        }
        for (int i = 0; i < 3; ++i) render(*r, 3000); // Incoming queue consumes 256 events per callback.
        const auto overflow = monitor_read(r.get(), request, "one")["midi"];
        CHECK(overflow["events"].size() == monitor_midi_events);
        CHECK(overflow["events"][0]["sequence"].get<int>() > 1);
        CHECK(overflow["total"] == overflow["events"].back()["sequence"]);
    });
    test("monitoring is ephemeral and independent across clients and graph replacement", [] {
        Engine e;
        edit(e, basic());
        const auto before = e.document().json();
        const Json request = {{"edges", {"a"}}, {"scope", "a"}};
        call(e, "monitor.read", request, "one");
        call(e, "monitor.read", request, "two");
        render(*e.renderer(), 6000);
        CHECK(call(e, "monitor.read", request, "one")["result"]["scope"].is_object());
        CHECK(call(e, "monitor.read", request, "two")["result"]["scope"].is_object());
        CHECK(e.document().json() == before);
        edit(e, Json::array({{{"op", "disconnect"}, {"id", "a"}}}));
        render(*e.renderer(), 6000);
        const auto result = call(e, "monitor.read", request, "one")["result"];
        CHECK(result["edges"][0]["available"] == false);
        CHECK(result["scope"].is_null());
        Engine control({48000, false});
        CHECK(call(control, "monitor.read", request)["result"]["available"] == false);
        Json too_many = Json::array();
        for (unsigned i = 0; i < 257; ++i)
            too_many.push_back("a");
        call(e, "monitor.read", {{"edges", too_many}}, "one", false);
    });
}
} // namespace
