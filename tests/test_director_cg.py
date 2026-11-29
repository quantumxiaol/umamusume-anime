import json

import pytest
from PIL import Image

from scripts import director, render_4k60


@pytest.fixture
def cg_project(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    for name, color in (("room", "blue"), ("park", "green"), ("cg", "red")):
        Image.new("RGB", (32, 18), color).save(tmp_path / f"{name}.png")
    catalog = {name: {"source": f"{name}.png"} for name in ("room", "park")}
    director.write_json(tmp_path / "catalog.json", catalog)
    source = {"projectId": "Story", "lines": []}
    for i in range(4):
        (tmp_path / f"l{i}.mp3").write_bytes(f"audio{i}".encode())
        source["lines"].append({"id": f"l{i}", "sceneId": "room_scene", "background": "room",
                                "characters": [], "audio": f"l{i}.mp3", "subtitleZh": f"第{i}句"})
    director.write_json(tmp_path / "script.json", source)
    plan = {"schemaVersion": 1, "projectId": "Story", "shots": [
        {"id": "moment", "startLineId": "l1", "endLineId": "l2", "sceneId": "room_scene",
         "background": "room", "image": "cg.png"}]}
    director.write_json(tmp_path / "cg.json", plan)
    args = director.build_parser().parse_args(["build", "--script", "script.json", "--content-root", "out",
        "--background-catalog", "catalog.json", "--width", "320", "--height", "180", "--line-gap-ms", "100"])
    monkeypatch.setattr(director, "audio_duration_ms", lambda _: 1000)
    return tmp_path, source, catalog, plan, args


def test_cg_is_inclusive_restores_stage_and_keeps_audio_subtitles(cg_project):
    root, source, _, _, args = cg_project
    before = (root / "script.json").read_bytes()
    director.build_project(args)
    project = root / "out/Story"
    baseline = json.loads((project / "timeline.json").read_text())
    audio = {p.name: (p.read_bytes(), p.stat().st_mtime_ns) for p in (project / "audio").glob("*.mp3")}
    args.cg_plan = "cg.json"
    director.build_project(args)
    current = json.loads((project / "timeline.json").read_text())
    assert current["audio"] == baseline["audio"]
    assert current["text"] == baseline["text"]
    assert [(x["startMs"], x["endMs"]) for x in current["elements"]] == [(x["startMs"], x["endMs"]) for x in baseline["elements"]]
    urls = [x["imageUrl"] for x in current["elements"]]
    assert urls[0] == urls[3] == baseline["elements"][0]["imageUrl"]
    assert urls[1] == urls[2] != urls[0]
    with Image.open(project / "images" / f"{urls[1]}.png") as image:
        assert image.getpixel((160, 90)) == (255, 0, 0)
    manifest = json.loads((project / ".director-manifest.json").read_text())
    assert manifest["frames"][urls[1]]["inputs"]["sprites"] == []
    assert manifest["lines"]["l1"]["eventCg"]["id"] == "moment"
    assert "eventCg" not in manifest["lines"]["l3"]
    assert (root / "script.json").read_bytes() == before
    assert {p.name: (p.read_bytes(), p.stat().st_mtime_ns) for p in (project / "audio").glob("*.mp3")} == audio
    # A changed CG invalidates only its baked visual, not normal shots or audio.
    Image.new("RGB", (32, 18), "yellow").save(root / "cg.png")
    director.build_project(args)
    changed = json.loads((project / "timeline.json").read_text())
    assert changed["elements"][1]["imageUrl"] != urls[1]
    assert changed["elements"][0]["imageUrl"] == urls[0]
    assert changed["audio"] == baseline["audio"]


@pytest.mark.parametrize("mutation, message", [
    (lambda s, p: p.update(projectId="Other"), "projectId"),
    (lambda s, p: p["shots"][0].update(startLineId="missing"), "unknown"),
    (lambda s, p: p["shots"][0].update(startLineId="l3"), "reversed"),
    (lambda s, p: s["lines"][2].update(sceneId="other"), "scene/background mismatch"),
    (lambda s, p: s["lines"][2].update(background="park"), "scene/background mismatch"),
    (lambda s, p: p["shots"].append(dict(p["shots"][0], id="overlap")), "overlapping"),
    (lambda s, p: p["shots"].append(dict(p["shots"][0])), "duplicate CG"),
    (lambda s, p: p["shots"][0].update(image="missing.png"), "not found"),
    (lambda s, p: s["lines"][1].pop("id"), "explicit unique"),
])
def test_invalid_plan_rejected_before_build(cg_project, mutation, message):
    root, source, catalog, plan, _ = cg_project
    mutation(source, plan)
    director.write_json(root / "cg.json", plan)
    with pytest.raises(director.DirectorError, match=message):
        director.load_cg_plan(root / "cg.json", script=source, lines=source["lines"], catalog=catalog, repo_root=root)


def test_nested_scenes_and_inserted_stable_ids(cg_project):
    root, source, catalog, plan, _ = cg_project
    inserted = dict(source["lines"][1], id="inserted")
    source["lines"].insert(2, inserted)
    nested_lines = [{k: v for k, v in line.items() if k not in ("sceneId", "background")} for line in source["lines"]]
    script = {"projectId": "Story", "scenes": [{"id": "room_scene", "background": "room", "lines": nested_lines}]}
    flat = director.flatten_lines(script)
    bound = director.load_cg_plan(root / "cg.json", script=script, lines=flat, catalog=catalog, repo_root=root)
    assert list(bound) == ["l1", "inserted", "l2"]


def test_no_cg_plan_is_backward_compatible(cg_project):
    root, _, _, _, args = cg_project
    director.build_project(args)
    manifest = json.loads((root / "out/Story/.director-manifest.json").read_text())
    assert "cgPlan" not in manifest
    assert all("eventCg" not in x for x in manifest["lines"].values())


def test_cg_suppresses_character_motion(cg_project):
    root, script, _, _, args = cg_project
    script["lines"][1]["characters"] = [{"sprite": "unneeded.png", "motion": {"type": "jump"},
                                        "emotionMark": {"type": "surprise"}}]
    director.write_json(root / "script.json", script)
    args.cg_plan = "cg.json"
    director.build_project(args)
    timeline = director.read_json(root / "out/Story/timeline.json")
    assert "spriteLayers" not in timeline["elements"][1]


def test_camera_cuts_reframe_the_final_stage_and_reuse_images_and_audio(cg_project):
    root, source, _, _, args = cg_project
    args.cg_plan = "cg.json"
    director.build_project(args)
    project = root / "out/Story"
    before = director.read_json(project / "timeline.json")
    assets = {p: p.stat().st_mtime_ns for directory in ("images", "audio") for p in (project / directory).iterdir()}
    for line in source["lines"][:2]:  # normal stage, then an event CG
        line["cameraCuts"] = [{"atMs": 215, "zoom": 1.6, "centerX": 0.3}, {"atMs": 800, "zoom": 1}]
    director.write_json(root / "script.json", source)
    director.build_project(args)
    after = director.read_json(project / "timeline.json")
    assert after["audio"] == before["audio"] and after["text"] == before["text"]
    assert [e["imageUrl"] for e in after["elements"]] == [e["imageUrl"] for e in before["elements"]]
    for element in after["elements"][:2]:
        assert element["cameraCuts"] == [
            {"atMs": 215, "zoom": 1.6, "centerX": 0.3, "centerY": 0.5},
            {"atMs": 800, "zoom": 1, "centerX": 0.5, "centerY": 0.5},
        ]
    assert after["elements"][2:] == before["elements"][2:]
    assert assets == {p: p.stat().st_mtime_ns for directory in ("images", "audio") for p in (project / directory).iterdir()}


@pytest.mark.parametrize("cuts", [
    [{"atMs": 1000, "zoom": 1}], [{"atMs": -1, "zoom": 1}],
    [{"atMs": 0, "zoom": 1}, {"atMs": 0, "zoom": 2}],
    [{"atMs": 0, "zoom": 0.5}], [{"atMs": 0, "zoom": 2, "centerY": 1.2}],
    [{"atMs": 0, "zoom": float("nan")}],
])
def test_camera_cuts_reject_invalid_time_or_view(cuts):
    with pytest.raises(director.DirectorError, match="l1: camera"):
        director.camera_cuts_for_line(cuts, "l1", 1000)


def test_timed_cg_rebuild_preserves_voice_captions_and_performance_clock(cg_project):
    root, script, _, plan, args = cg_project
    args.content_root = str(root / "my-video/public/content")
    line = script["lines"][1]
    line.update(characters=[{"speakerId": "hero", "sprite": "park.png", "motion": {"type": "jump"}}],
                cameraCuts=[{"atMs": 250, "zoom": 2}])
    director.write_json(root / "script.json", script)
    director.build_project(args)
    project = root / "my-video/public/content/Story"
    before = director.read_json(project / "timeline.json")
    audio_dates = {path: path.stat().st_mtime_ns for path in (project / "audio").iterdir()}
    closeup = dict(plan["shots"][0], endLineId="l1", startOffsetMs=100, endOffsetMs=350)
    second = dict(closeup, id="second", startOffsetMs=700, image="room.png")
    del second["endOffsetMs"]
    plan["schemaVersion"] = 2
    plan["shots"] = [second, closeup]
    director.write_json(root / "cg.json", plan)
    args.cg_plan = "cg.json"
    director.build_project(args)
    after = director.read_json(project / "timeline.json")
    assert after["audio"] == before["audio"] and after["text"] == before["text"]
    stage, cut, resumed, last = after["elements"][1:5]
    assert [(shot["startMs"], shot["endMs"]) for shot in (stage, cut, resumed, last)] == [
        (1100, 1200), (1200, 1450), (1450, 1800), (1800, 2200)]
    assert all(shot["sourceLineId"] == "l1" for shot in (stage, cut, resumed, last))
    assert stage["id"] == "l1" and all("id" not in shot for shot in (cut, resumed, last))
    assert before["elements"][1]["imageUrl"] == stage["imageUrl"] == resumed["imageUrl"] != cut["imageUrl"]
    assert "spriteLayers" not in cut and "cameraCuts" not in cut
    assert resumed["cueOffsetMs"] == 350 and resumed["cameraCuts"] == stage["cameraCuts"]
    assert resumed["spriteLayers"] == stage["spriteLayers"]
    assert after["elements"][5:] == before["elements"][2:]
    config = render_4k60.RenderConfig(repo_root=root, project="Story", composition="Story",
        output_slug="story", output_path=root / "story.mp4", tts_engine="fishspeech",
        tts_url="http://127.0.0.1:8002", width=args.width, height=args.height)
    assert render_4k60.validate_timeline(config).item_count == 7
    director.build_project(args)
    assert director.read_json(project / "timeline.json") == after
    assert all(path.stat().st_mtime_ns == stamp for path, stamp in audio_dates.items())
    args.cg_plan = None
    director.build_project(args)
    assert director.read_json(project / "timeline.json") == before
    assert not (project / "images" / (cut["imageUrl"] + ".png")).exists()


@pytest.mark.parametrize("offsets,message", [
    ({"startOffsetMs": True}, "invalid insert"), ({"endOffsetMs": 0}, "invalid insert"),
    ({"startOffsetMs": 700, "endOffsetMs": 500}, "invalid insert"),
    ({"endOffsetMs": 1001}, "outside"), ({"startOffsetMs": 1000}, "outside"),
    ({"endLineId": "l2", "startOffsetMs": 10}, "single line"),
])
def test_invalid_insert_aborts_before_publishing_timeline(cg_project, offsets, message):
    root, _, _, plan, args = cg_project
    director.build_project(args)
    path = root / "out/Story/timeline.json"
    before = path.read_bytes()
    plan["schemaVersion"] = 2
    plan["shots"][0].update({"endLineId": "l1", **offsets})
    director.write_json(root / "cg.json", plan)
    args.cg_plan = "cg.json"
    with pytest.raises(director.DirectorError, match=message):
        director.build_project(args)
    assert path.read_bytes() == before


def test_unversioned_offsets_and_overlapping_inserts_are_not_silently_applied(cg_project):
    root, script, catalog, plan, _ = cg_project
    insert = dict(plan["shots"][0], endLineId="l1", endOffsetMs=500)
    plan["shots"] = [insert]
    for version, extra, expected in ((1, [], "schemaVersion 2"),
                                     (2, [dict(insert, id="collision", startOffsetMs=200)], "overlapping")):
        plan.update(schemaVersion=version, shots=[insert, *extra])
        director.write_json(root / "cg.json", plan)
        with pytest.raises(director.DirectorError, match=expected):
            director.load_cg_plan(root / "cg.json", script=script, lines=script["lines"], catalog=catalog, repo_root=root)


def test_blanket_neutral_overrides_warn_in_soft_mode(cg_project, capsys):
    root, script, _, _, args = cg_project
    for line, speaker in zip(script["lines"], ("A", "B", "A", "B")):
        line.update(speakerId=speaker, focus="neutral",
                    characters=[{"speakerId": "A", "sprite": "cg.png"}, {"speakerId": "B", "sprite": "park.png"}])
    director.write_json(root / "script.json", script)
    args.dialogue_focus = "soft"
    director.build_project(args)
    assert "all 4 paired dialogue lines have neutral focus" in capsys.readouterr().err


def test_soft_two_shot_hands_off_light_without_moving_the_actors(cg_project):
    root, script, _, _, args = cg_project
    for line, speaker in zip(script["lines"], ("A", "B", "Voice-over", "A")):
        line.update(speakerId=speaker, type="narration" if speaker == "Voice-over" else "dialogue",
                    characters=[{"speakerId": "A", "slot": "left", "sprite": "park.png"},
                                {"speakerId": "B", "slot": "right", "sprite": "cg.png"}])
    script["lines"][-1]["focus"] = "neutral"
    director.write_json(root / "script.json", script)
    args.dialogue_focus = "soft"
    director.build_project(args)
    shots = director.read_json(root / "out/Story/timeline.json")["elements"]
    assert len({shot["imageUrl"] for shot in shots}) == 1
    poses = [[{key: value for key, value in layer.items() if key != "speakerFocus"}
              for layer in shot["spriteLayers"]] for shot in shots]
    assert all(pose == poses[0] for pose in poses)
    dim = director.PAIRED_LISTENER_BRIGHTNESS
    bright, listener = shots[0]["spriteLayers"]
    assert "speakerFocus" not in bright and listener["speakerFocus"] == {"from": dim, "to": dim, "durationMs": 0}
    assert [layer["speakerFocus"] for layer in shots[1]["spriteLayers"]] == [
        {"from": 1, "to": dim, "durationMs": 160}, {"from": dim, "to": 1, "durationMs": 160}]
    assert shots[2]["spriteLayers"][0]["speakerFocus"]["to"] == dim
    assert shots[3]["spriteLayers"][0]["speakerFocus"]["to"] == 1
    script["lines"][1]["sceneId"] = "another_scene"
    director.write_json(root / "script.json", script)
    director.build_project(args)
    new_scene = director.read_json(root / "out/Story/timeline.json")["elements"][1]
    assert new_scene["spriteLayers"][0]["speakerFocus"] == {"from": dim, "to": dim, "durationMs": 0}
    args.no_auto_focus = True
    director.build_project(args)
    unlit = director.read_json(root / "out/Story/timeline.json")["elements"]
    assert all("spriteLayers" not in shot for shot in unlit)


def test_expression_swaps_keep_the_pair_focus_and_export_each_face(cg_project):
    root, script, _, _, args = cg_project
    args.dialogue_focus = "soft"
    for name, eyes in (("pout", "blue"), ("glance", "green"), ("smile", "brown")):
        face = Image.new("RGBA", (24, 32))
        face.paste("white", (8, 4, 21, 30))
        face.paste(eyes, (10, 9, 13, 12))
        if name == "smile":
            face.putpixel((1, 11), (255, 255, 255, 255))
        face.save(root / f"{name}.png")
    for line, speaker in zip(script["lines"], ("A", "B", "Voice-over", "A")):
        line.update(type="narration" if speaker == "Voice-over" else "dialogue", speakerId=speaker,
                    characters=[{"speakerId": "A", "slot": "left", "sprite": "pout.png"},
                                {"speakerId": "B", "slot": "right", "sprite": "cg.png"}])
    director.write_json(root / "script.json", script)
    director.build_project(args)
    timeline = root / "out/Story/timeline.json"
    baseline = director.read_json(timeline)
    for line, face in zip(script["lines"], ("pout", "glance", "smile", "pout")):
        line["characters"][0]["sprite"] = f"{face}.png"
    director.write_json(root / "script.json", script)
    director.build_project(args)
    after = director.read_json(timeline)
    assert after["audio"] == baseline["audio"] and after["text"] == baseline["text"]
    for original, revised in zip(baseline["elements"], after["elements"]):
        assert [layer.get("speakerFocus") for layer in revised["spriteLayers"]] == [
            layer.get("speakerFocus") for layer in original["spriteLayers"]]
        assert revised["imageUrl"] == original["imageUrl"]
    swapped = [shot["spriteLayers"][0] for shot in after["elements"]]
    assert len({layer["imageUrl"] for layer in swapped}) == 3
    assert swapped[1]["width"] != swapped[2]["width"]  # Only the transparent crop changed.
    director.build_project(args)
    assert director.read_json(timeline) == after


@pytest.fixture
def paired_script(cg_project):
    root, script, _, plan, args = cg_project
    args.dialogue_focus = "soft"
    for line, speaker in zip(script["lines"], ("A", "B", "A", "B")):
        line.update(speakerId=speaker, characters=[{"speakerId": "A", "sprite": "cg.png", "slot": "left"},
                                                  {"speakerId": "B", "sprite": "park.png", "slot": "right"}])
    return root, script, plan, args


@pytest.mark.parametrize("actor_change", [
    {"slot": "right"}, {"spriteScale": 0.6}, {"sprite": "wide.png"}, {"speakerId": "guest"},
])
def test_changed_pair_or_standing_position_starts_fresh(paired_script, actor_change):
    root, script, _, args = paired_script
    Image.new("RGBA", (64, 18), "white").save(root / "wide.png")
    script["lines"][1]["characters"][0].update(actor_change)
    director.write_json(root / "script.json", script)
    director.build_project(args)
    shot = director.read_json(root / "out/Story/timeline.json")["elements"][1]
    assert shot["spriteLayers"][0]["speakerFocus"] == {
        "from": director.PAIRED_LISTENER_BRIGHTNESS, "to": director.PAIRED_LISTENER_BRIGHTNESS, "durationMs": 0}
    assert "speakerFocus" not in shot["spriteLayers"][1]


def test_same_pair_resets_at_unnamed_scene_and_background_changes(paired_script):
    root, script, _, args = paired_script
    lines = script.pop("lines")
    for line in lines:
        del line["sceneId"]
    for line in lines[2:]:
        line["background"] = "park"
    script["scenes"] = [{"lines": lines[:1]}, {"lines": lines[1:]}]
    director.write_json(root / "script.json", script)
    director.build_project(args)
    shots = director.read_json(root / "out/Story/timeline.json")["elements"]
    assert [max(layer.get("speakerFocus", {}).get("durationMs", 0) for layer in shot["spriteLayers"])
            for shot in shots] == [0, 0, 0, 160]


@pytest.mark.parametrize("offsets,expected_handoff", [
    ({}, 0), ({"startOffsetMs": 200}, 0), ({"startOffsetMs": 200, "endOffsetMs": 700}, 160),
])
def test_focus_resumes_only_if_pair_is_back_on_screen_before_next_line(paired_script, offsets, expected_handoff):
    root, script, plan, args = paired_script
    plan["schemaVersion"] = 2
    plan["shots"][0].update(endLineId="l1", **offsets)
    director.write_json(root / "cg.json", plan)
    director.write_json(root / "script.json", script)
    args.cg_plan = "cg.json"
    director.build_project(args)
    shots = director.read_json(root / "out/Story/timeline.json")["elements"]
    layers = next(shot["spriteLayers"] for shot in shots if shot.get("id") == "l2")
    assert max(layer.get("speakerFocus", {}).get("durationMs", 0) for layer in layers) == expected_handoff
