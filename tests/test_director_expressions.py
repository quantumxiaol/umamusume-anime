import json
from pathlib import Path

import pytest
from PIL import Image

from scripts import director, video_workflow


@pytest.fixture
def cast(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    recipes = Path("scripts/expression_recipes")
    recipes.mkdir(parents=True)
    Image.new("RGB", (80, 48), "white").save("room.png")
    Path("catalog.json").write_text("{}")
    for speaker, variant, face in [("one", "ZF", "red"), ("one", "JSF", "gold"), ("two", "ZF", "blue")]:
        base = Path("characters", speaker, f"{variant}_pose.png")
        base.parent.mkdir(parents=True, exist_ok=True)
        Image.new("RGBA", (12, 20), "gray").save(base)
        output = Path("characters_live2d", speaker, variant)
        output.mkdir(parents=True)
        Image.new("RGBA", (12, 20), face).save(output / "glance.png")
        (recipes / f"{speaker}_{variant}.json").write_text(json.dumps({
            "speakerId": speaker, "source": str(base), "output": str(output),
            "expressions": {"glance": "Look at the partner.", "smile": "Smile."},
        }))
    scene = {"id": "room", "background": "room.png", "characters": [
        {"speakerId": "one", "slot": "left"}, {"speakerId": "two", "slot": "right"}],
        "lines": [{"id": f"l{i}", "speakerId": "two", "subtitleZh": "好"} for i in range(5)]}
    scene["lines"][1]["expressions"] = {"uma_one": "glance", "two": "glance"}
    scene["lines"][2]["expressions"] = {"one": "glance", "two": "glance"}
    script = {"projectId": "Study", "scenes": [scene]}
    Path("story.json").write_text(json.dumps(script))
    return script


def test_production_resolves_both_faces_and_restores_inherited_cast(cast):
    args = director.build_parser().parse_args(["build", "--script", "story.json", "--content-root", "out",
        "--background-catalog", "catalog.json", "--dialogue-focus", "soft", "--width", "80", "--height", "48"])
    director.build_project(args)
    folder = Path("out/Study")
    timeline = json.loads((folder / "timeline.json").read_text())
    by_line = {e["id"]: e["spriteLayers"] for e in timeline["elements"]}
    def pixels(layer):
        with Image.open(folder / "images" / (layer["imageUrl"] + ".png")) as im:
            return im.getpixel((im.width // 2, im.height // 2))
    assert [pixels(layer) for layer in by_line["l1"]] == [(255, 0, 0, 255), (0, 0, 255, 255)]
    assert by_line["l1"] == by_line["l2"]
    assert all(pixels(layer) == (128, 128, 128, 255) for layer in by_line["l3"])
    assert json.loads(Path("story.json").read_text()) == cast
    assert {"l1", "l3"} <= set(video_workflow.default_preview_ids(timeline, cast))
    inventory = director.expression_inventory(director.build_parser().parse_args([
        "list-expressions", "--script", "story.json", "--speaker-id", "one"]))
    assert len(inventory) == 1
    assert inventory[0]["ready"] == ["glance"] and inventory[0]["missing"] == ["smile"]
    assert inventory[0]["requested"] == {"glance": ["l1", "l2"]}


def test_pose_binding_handles_variants_legacy_paths_and_missing_art(cast):
    root = Path.cwd()
    poses = director.expression_index(root)
    def resolve(actor, cue):
        line = {"id": "beat", "characters": [actor], "expressions": cue}
        return director.apply_expressions(line, poses, root / "characters", root)["characters"][0]["sprite"]
    race = resolve({"speakerId": "one", "spriteVariant": "JSF"}, {"one": "glance"})
    assert Path(race).relative_to(root).as_posix() == "characters_live2d/one/JSF/glance.png"
    assert resolve({"id": "one", "sprite": race}, {"one": "glance"}) == race
    with pytest.raises(director.DirectorError, match="beat: one / ZF_pose.png / smile: missing"):
        resolve({"speakerId": "one"}, {"one": "smile"})
    with pytest.raises(director.DirectorError, match="unknown expression"):
        resolve({"speakerId": "one"}, {"one": "blink"})
    with pytest.raises(director.DirectorError, match="not on screen"):
        resolve({"speakerId": "one"}, {"two": "glance"})
    with pytest.raises(director.DirectorError, match="no JSF base sprite"):
        resolve({"speakerId": "two", "spriteVariant": "JSF"}, {"two": "glance"})
    alternate = Path("characters/one/JSF_2_alt.png")
    Image.new("RGBA", (12, 20), "green").save(alternate)
    with pytest.raises(director.DirectorError, match="no expression recipe"):
        resolve({"speakerId": "one", "sprite": str(alternate)}, {"one": "glance"})
