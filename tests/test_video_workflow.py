import argparse
import copy
from pathlib import Path

import pytest

from scripts import video_workflow as workflow
from scripts.workflow_io import lines, read, sha256, write


@pytest.fixture
def project(tmp_path, monkeypatch):
    monkeypatch.setattr(workflow, "ROOT", tmp_path)
    script = tmp_path / "story_script.json"
    for name in ("a", "b"):
        (tmp_path / f"{name}.wav").write_bytes(name.encode())
    write(script, {"projectId": "Demo", "lines": [
        {"id": "a", "speakerId": "A", "audio": str(tmp_path / "a.wav"), "spokenText": "こんにちは", "subtitleZh": "你好"},
        {"id": "b", "speakerId": "B", "audio": str(tmp_path / "b.wav"), "spokenText": "また明日", "subtitleZh": "明天见"}]})
    write(tmp_path / "my-video/public/content/Demo/timeline.json", {
        "text": [{"id": "a", "startMs": 0, "endMs": 900}, {"id": "b", "startMs": 1000, "endMs": 2000}],
        "elements": [{"startMs": 0, "endMs": 2100}]})
    return script


def args(**kwargs):
    return argparse.Namespace(project=None, line_id=None, speaker_id=None, text=None, at=None, intro_ms=1000, **kwargs)


@pytest.mark.parametrize("stamp, expected, gap", [("0.5", [], False), ("1", ["a"], False),
    ("1.95", ["a"], True), ("00:02", ["b"], False), ("3.1", [], False)])
def test_locate_intro_and_gap(project, stamp, expected, gap):
    query = args()
    query.at = stamp
    found = workflow.locate(project, query)["lines"]
    assert [x["id"] for x in found] == expected
    if found:
        assert found[0]["inGap"] == gap


def test_locate_text_and_unknown_id(project):
    query = args()
    query.text = "明天"
    assert [x["id"] for x in workflow.locate(project, query)["lines"]] == ["b"]
    query.line_id = ["typo"]
    with pytest.raises(ValueError, match="Unknown"):
        workflow.locate(project, query)


def test_locate_unsubtitled_audio_visual_hold_and_following_lines(project):
    script = read(project)
    script["lines"][1:1] = [{"id": "flute"}, {"id": "look"}]
    write(project, script)
    timeline = {"text": [{"id": "a", "startMs": 0, "endMs": 800},
                         {"id": "b", "startMs": 2600, "endMs": 3000}],
                "audio": [{"audioUrl": "a", "startMs": 0, "endMs": 900},
                          {"audioUrl": "flute", "startMs": 1000, "endMs": 1900}],
                "elements": [{"startMs": 0, "endMs": 1000}, {"startMs": 1000, "endMs": 1400},
                             {"startMs": 1400, "endMs": 2000, "sourceLineId": "flute"},
                             {"id": "look", "startMs": 2000, "endMs": 2600}, {"startMs": 2600, "endMs": 3000}]}
    write(project.parent / "my-video/public/content/Demo/timeline.json", timeline)
    query = args()
    for timestamp, expected in (("1.85", ("a", False)), ("1.95", ("a", True)), ("2", ("flute", False)),
                                ("2.5", ("flute", False)), ("2.95", ("flute", True)),
                                ("3", ("look", False)), ("3.6", ("b", False))):
        query.at = timestamp
        result, = workflow.locate(project, query)["lines"]
        assert (result["id"], result["inGap"]) == expected
        if result["id"] == "flute":
            assert (result["videoStartMs"], result["videoEndMs"]) == (2000, 2900)
            assert not result["scriptSubtitlesMatchTimeline"]


def test_timed_insert_preview_straddles_cuts_and_uses_original_cue_clock(tmp_path):
    shot = {"startMs": 0, "endMs": 300, "imageUrl": "stage", "sourceLineId": "beat",
            "cameraCuts": [{"atMs": 700}], "spriteLayers": [
            {"motion": {"type": "jump", "startMs": 600, "endMs": 800}},
            {"speakerFocus": {"from": .76, "to": 1, "durationMs": 160}}]}
    timeline = {"elements": [shot, {"startMs": 300, "endMs": 600, "sourceLineId": "beat"},
                             {**shot, "startMs": 600, "endMs": 1000, "cueOffsetMs": 600}],
                "text": [], "audio": [{"audioUrl": "beat", "startMs": 0, "endMs": 1000}]}
    plan = workflow.preview_plan(timeline, tmp_path, None)
    names = {Path(still["output"]).name for still in plan}
    assert {"beat.cut-77.png", "beat.cut-78.png", "beat.cut-95.png", "beat.cut-96.png",
            "beat.cut-101.png", "beat.cut-102.png", "beat.motion-102.png", "beat.focus-65.png"} <= names
    assert len(plan) == len(names)
    assert all(still["frame"] < 120 for still in plan)


def test_vn_preview_includes_title_and_a_same_speaker_gap(tmp_path):
    cues = [{"id": name, "startMs": index * 1000, "endMs": index * 1000 + 900}
            for index, name in enumerate("abcde")]
    cues[1]["continuePanel"] = True
    timeline = {"presentation": "vn", "text": cues, "elements": [dict(cue, imageUrl="room") for cue in cues]}
    plan = workflow.preview_plan(timeline, tmp_path, None)
    names = {Path(still["output"]).name for still in plan}
    assert {"a.title-30.png", "b.panel-113.png", "b.panel-117.png", "b.panel-120.png"} <= names
    assert not any("title-" in still["output"] for still in workflow.preview_plan(timeline, tmp_path, ["b"]))


def test_cut_return_at_voice_end_keeps_gap_associated_with_its_line():
    timeline = {"elements": [{"sourceLineId": "a", "startMs": 0, "endMs": 500},
                             {"sourceLineId": "a", "startMs": 500, "endMs": 900},
                             {"sourceLineId": "a", "startMs": 900, "endMs": 1000},
                             {"startMs": 1000, "endMs": 2000}],
                "text": [], "audio": [{"audioUrl": "a", "startMs": 0, "endMs": 900},
                                      {"audioUrl": "b", "startMs": 1000, "endMs": 2000}]}
    assert workflow.line_intervals(timeline) == {"a": (0, 900, 1000), "b": (1000, 2000, 2000)}


def test_locate_qc_hash_must_match(project):
    write(project.parent / "story_audio_qc/qc_report.json", {"lines": [{"id": "a", "sha256": "wrong", "status": "pass"}]})
    assert workflow.locate(project, args())["lines"][0]["qcMatchesAudio"] is False


def create_repair(project, patch=None):
    query = args(script=str(project), work_dir=str(project.parent / "repair"), patch=patch)
    query.line_id = ["a"]
    workflow.repair_create(query)
    return Path(query.work_dir)


def test_repair_isolated_and_idempotent_safety(project):
    original = project.read_bytes()
    patch = project.parent / "patch.json"
    write(patch, {"a": {"spokenText": "新しい声"}})
    work = create_repair(project, str(patch))
    assert project.read_bytes() == original
    assert read(work / "candidate_script.json")["lines"][0]["spokenText"] == "新しい声"
    assert read(work / "candidate_script.json")["lines"][0]["audio"] == str(work / "candidates/a.wav")
    assert (project.parent / "a.wav").read_bytes() == b"a"
    with pytest.raises(ValueError, match="already exists"):
        create_repair(project)


def test_repair_refuses_source_change(project):
    work = create_repair(project)
    script = read(project)
    script["title"] = "changed"
    write(project, script)
    with pytest.raises(ValueError, match="inputs changed"):
        workflow.repair_stage(argparse.Namespace(action="compare", work_dir=str(work)))


def test_repair_refuses_audio_change(project):
    work = create_repair(project)
    (project.parent / "a.wav").write_bytes(b"changed")
    with pytest.raises(ValueError, match="Original WAV changed"):
        workflow.repair_stage(argparse.Namespace(action="compare", work_dir=str(work)))


def test_repair_only_applied_lines_update_script(project, monkeypatch):
    patch = project.parent / "patch.json"
    write(patch, {"a": {"spokenText": "new"}})
    work = create_repair(project, str(patch))
    before_b = copy.deepcopy(read(project)["lines"][1])
    candidate = work / "candidates/a.wav"
    candidate.parent.mkdir()
    candidate.write_bytes(b"candidate")
    def fake_compare(_):
        (project.parent / "a.wav").write_bytes(candidate.read_bytes())
        write(work / "candidates/comparison_report.json", {"comparisons": [
            {"id": "a", "applied": True, "candidate": {"sha256": sha256(candidate)}}]})
    monkeypatch.setattr(workflow, "run", fake_compare)
    workflow.repair_stage(argparse.Namespace(action="apply", work_dir=str(work)))
    assert read(project)["lines"][0]["spokenText"] == "new"
    assert read(project)["lines"][1] == before_b
    assert (project.parent / "b.wav").read_bytes() == b"b"
    assert read(work / "source_before_apply.json")["lines"][0]["spokenText"] != "new"


def test_failed_candidate_never_changes_script(project, monkeypatch):
    work = create_repair(project)
    before = project.read_bytes()
    def fake_compare(_):
        write(work / "candidates/comparison_report.json", {"comparisons": [{"id": "a", "applied": False}]})
    monkeypatch.setattr(workflow, "run", fake_compare)
    workflow.repair_stage(argparse.Namespace(action="apply", work_dir=str(work)))
    assert project.read_bytes() == before


def test_duplicate_ids_and_output_paths_rejected(project):
    script = read(project)
    script["lines"][1]["id"] = "a"
    with pytest.raises(ValueError, match="stable id"):
        lines(script)
    script["lines"][1]["id"] = "b"
    script["lines"][1]["audio"] = script["lines"][0]["audio"]
    with pytest.raises(ValueError, match="share"):
        lines(script)


def test_nested_scene_lines_are_mutable():
    script = {"scenes": [{"lines": [{"id": "a"}]}]}
    lines(script)[0]["subtitleZh"] = "改了"
    assert script["scenes"][0]["lines"][0]["subtitleZh"] == "改了"


def test_motion_stills_include_both_leans_and_stay_inside_final_frame():
    shot = {"startMs": 17, "endMs": 1017, "spriteLayers": [
        {"motion": {"type": "sway", "startMs": 100, "endMs": 1000}}, {}
    ]}
    assert workflow.motion_preview_frames(shot, 120) == [67, 83, 105, 120]


def test_camera_stills_straddle_the_cut_at_fractional_sequence_starts():
    shot = {"startMs": 17, "cameraCuts": [{"atMs": ms} for ms in [0, 483, 484, 999]]}
    assert workflow.camera_preview_frames(shot, 118) == [61, 62, 89, 90, 91]


def test_preview_captures_spin_and_listener_mark_independently():
    shot = {"startMs": 0, "endMs": 1050, "spriteLayers": [
        {"motion": {"type": "spin", "startMs": 0, "endMs": 800}},
        {"emotionMark": {"type": "heart", "startMs": 200, "endMs": 1000}}]}
    assert workflow.motion_preview_frames(shot, 122) == [60, 72, 84, 96, 108]
    assert workflow.motion_preview_frames(shot, 122, "emotionMark") == [71, 96, 120]


def test_pipeline_does_not_allow_overwrite_or_backend_override():
    config = {"script": "x", "tts": {"engine": "fishspeech", "url": "http://127.0.0.1:8002", "modelId": "s2", "args": ["--overwrite"]}}
    with pytest.raises(ValueError, match="override"):
        workflow.tts_options(config)


@pytest.mark.parametrize("value", ["nan", "inf", "-1", "1:60", "1:2:3:4"])
def test_invalid_timestamp(value):
    with pytest.raises(ValueError):
        workflow.seconds(value)


@pytest.fixture
def pipeline(project, monkeypatch):
    config_path = project.parent / "story.workflow.json"
    config = {"script": str(project), "tts": {"engine": "fishspeech", "url": "http://127.0.0.1:8002", "modelId": "s2-v1"}}
    write(config_path, config)
    keys = {"audio": "audio-v1", "visual": "visual-v1"}
    monkeypatch.setattr(workflow, "audio_key", lambda _: keys["audio"])
    monkeypatch.setattr(workflow, "visual_key", lambda _: keys["visual"])
    commands = []
    monkeypatch.setattr(workflow, "run", lambda cmd, **kw: commands.append(cmd))
    def qc(cmd, **kw):
        commands.append(cmd)
        write(Path(cmd[cmd.index("--report") + 1]), {"summary": {"error": 0, "review": 0, "roletoneErrors": 0}})
        return argparse.Namespace(returncode=0)
    monkeypatch.setattr(workflow.subprocess, "run", qc)
    monkeypatch.setattr(workflow, "subtitle_check", lambda script, output, project: write(output, {"flagged": []}))
    def preview(script, output, ids, project):
        report = {"stills": [{"id": "a", "output": str(output / "a.png")}]}
        write(output / "preview.json", report)
        (output / "a.png").write_bytes(b"still")
        return report
    monkeypatch.setattr(workflow, "preview", preview)
    return config_path, keys, commands


def pipeline_args(config, command="run", **kwargs):
    return argparse.Namespace(config=str(config), command=command, until="render", accept_warnings=False, **kwargs)


@pytest.mark.parametrize("location", [None, "remote"])
def test_pipeline_review_gates_and_final_wrapper_only(pipeline, monkeypatch, location):
    config, keys, commands = pipeline
    if location:
        saved = read(config)
        saved["tts"]["location"] = location  # A remote GPU reached through loopback.
        write(config, saved)
    monkeypatch.setenv("TTS_LOCATION", "local")
    workflow.workflow(pipeline_args(config))
    assert not any("director.py" in " ".join(c) for c in commands)
    workflow.workflow(pipeline_args(config, "approve", stage="audio"))
    workflow.workflow(pipeline_args(config))
    assert any("director.py" in " ".join(c) and "100" in c for c in commands)
    assert not any("--presentation" in c for c in commands)
    assert not any("render_4k60.sh" in " ".join(c) for c in commands)
    workflow.workflow(pipeline_args(config, "approve", stage="visual"))
    workflow.workflow(pipeline_args(config))
    final = commands[-1]
    assert final[0].endswith("render_4k60.sh")
    assert final[-2:] == ["--tts-url", "http://127.0.0.1:8002"]
    assert final[final.index("--tts-location") + 1] == (location or "auto")
    assert sum("audio_qc.py" in " ".join(c) for c in commands) == 1


def test_presentation_uses_existing_audio_review(project):
    characters = project.parent / "characters"
    for speaker in ("A", "B"):
        folder = characters / speaker
        folder.mkdir(parents=True)
        (folder / "reference.wav").write_bytes(b"reference")
        (folder / "reference_jp.txt").write_text("おはよう")
    config = {"script": str(project), "tts": {"engine": "fishspeech", "url": "http://127.0.0.1:8002",
              "modelId": "s2", "args": ["--characters-root", str(characters)]}}
    assert workflow.audio_key(config) == workflow.audio_key({**config, "presentation": "vn", "dialogueFocus": "soft"})


def test_pipeline_changes_revoke_approval(pipeline):
    config, keys, _ = pipeline
    workflow.workflow(pipeline_args(config))
    keys["audio"] = "new audio"
    with pytest.raises(ValueError, match="changed"):
        workflow.workflow(pipeline_args(config, "approve", stage="audio"))


def test_cg_config_forwarding_and_boundary_previews(pipeline):
    config_path, _, commands = pipeline
    config = read(config_path)
    plan = config_path.parent / "cg.json"
    write(plan, {"shots": [{"startLineId": "a", "endLineId": "a", "image": "cg.png"}]})
    config["cgPlan"] = str(plan)
    config["dialogueFocus"] = "soft"
    config["presentation"] = "vn"
    write(config_path, config)
    workflow.workflow(pipeline_args(config_path))
    workflow.workflow(pipeline_args(config_path, "approve", stage="audio"))
    workflow.workflow(pipeline_args(config_path))
    command = next(c for c in commands if "director.py" in " ".join(c))
    assert command[command.index("--cg-plan") + 1] == str(plan)
    assert command[command.index("--dialogue-focus") + 1] == "soft"
    assert command[command.index("--presentation") + 1] == "vn"
    assert workflow.cg_preview_ids(config) == ["a", "b"]


def test_cg_source_and_plan_are_part_of_visual_review_key(project):
    root = project.parent
    for name in ("remotion.config.ts", "package.json", "pnpm-lock.yaml"):
        (root / "my-video" / name).write_text("renderer")
    image = root / "cg.png"
    image.write_bytes(b"first image")
    plan = root / "cg.json"
    write(plan, {"shots": [{"image": str(image)}]})
    config = {"script": str(project), "cgPlan": str(plan)}
    first = workflow.visual_key(config)
    assert first != workflow.visual_key({**config, "presentation": "vn"})
    image.write_bytes(b"second image")
    second = workflow.visual_key(config)
    assert first != second
    write(plan, {"shots": [{"image": str(image), "startLineId": "b"}]})
    assert second != workflow.visual_key(config)


def test_pipeline_changed_preview_cannot_be_approved(pipeline):
    config, _, _ = pipeline
    workflow.workflow(pipeline_args(config))
    workflow.workflow(pipeline_args(config, "approve", stage="audio"))
    workflow.workflow(pipeline_args(config))
    (config.with_suffix(".work") / "stills/a.png").write_bytes(b"changed preview")
    with pytest.raises(ValueError, match="previews changed"):
        workflow.workflow(pipeline_args(config, "approve", stage="visual"))


def test_old_cut_stills_do_not_become_part_of_new_review(pipeline):
    config, _, _ = pipeline
    workflow.workflow(pipeline_args(config))
    workflow.workflow(pipeline_args(config, "approve", stage="audio"))
    stale = config.with_suffix(".work") / "stills/a.cut-123.png"
    stale.parent.mkdir(exist_ok=True)
    stale.write_bytes(b"old cut")
    workflow.workflow(pipeline_args(config))
    assert str(stale) not in read(config.with_suffix(".work") / "state.json")["visualReports"]
    assert stale.read_bytes() == b"old cut"


def test_pipeline_failure_cannot_reuse_old_qc_report(pipeline, monkeypatch):
    config, keys, _ = pipeline
    workflow.workflow(pipeline_args(config))
    keys["audio"] = "v2"
    monkeypatch.setattr(workflow.subprocess, "run", lambda *a, **kw: argparse.Namespace(returncode=1))
    with pytest.raises(ValueError, match="new report"):
        workflow.workflow(pipeline_args(config))


def test_repair_parameter_override_is_reusable_under_production_settings(project, monkeypatch):
    from scripts.synthesize_script import build_parser as tts_parser
    from scripts.tts_manifest import cache_status, record, request_fingerprint
    character = project.parent / "characters/A"
    character.mkdir(parents=True)
    (character / "reference.wav").write_bytes(b"reference")
    (character / "reference_jp.txt").write_text("reference words")
    production = tts_parser().parse_args(["--script", str(project), "--tts-engine", "fishspeech",
        "--model-id", "s2-v1", "--characters-root", str(character.parent), "--temperature", "0.7"])
    original = read(project)["lines"][0]
    record(Path(original["audio"]), original, request_fingerprint(original, production),
           endpoint="local", settings=vars(production))
    patch = project.parent / "patch.json"
    write(patch, {"a": {"spokenText": "changed sentence"}})
    work = create_repair(project, str(patch))
    candidate_line = read(work / "candidate_script.json")["lines"][0]
    candidate = Path(candidate_line["audio"])
    candidate.parent.mkdir()
    candidate.write_bytes(b"new voice")
    retry = copy.deepcopy(production)
    retry.temperature = 0.2
    record(candidate, candidate_line, request_fingerprint(candidate_line, retry), endpoint="local", settings=vars(retry))
    def apply(_):
        Path(original["audio"]).write_bytes(candidate.read_bytes())
        write(work / "candidates/comparison_report.json", {"comparisons": [
            {"id": "a", "applied": True, "candidate": {"sha256": sha256(candidate)}}]})
    monkeypatch.setattr(workflow, "run", apply)
    workflow.repair_stage(argparse.Namespace(action="apply", work_dir=str(work)))
    new_line = read(project)["lines"][0]
    assert cache_status(Path(new_line["audio"]), request_fingerprint(new_line, production)) == "accepted"
    (character / "reference.wav").write_bytes(b"another reference")
    assert cache_status(Path(new_line["audio"]), request_fingerprint(new_line, production)) == "stale"
