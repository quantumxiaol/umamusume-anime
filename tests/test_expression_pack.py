import json
import subprocess
from pathlib import Path

import pytest
from PIL import Image


CLI = Path(__file__).resolve().parents[1] / "scripts/expression_pack.mjs"


@pytest.fixture
def pose(tmp_path):
    source = Image.new("RGBA", (17, 15), (24, 53, 87, 255))
    source.putpixel((6, 5), (24, 53, 87, 67))
    source.putpixel((7, 5), (9, 12, 34, 0))
    source.save(tmp_path / "sprite.png")
    return {
        "source": str(tmp_path / "sprite.png"),
        "crop": {"x": 3, "y": 2, "size": 9},
        "referenceSize": 18,
        "regions": [[[2, 2], [16, 2], [16, 16], [2, 16]]],
        "feather": 0,
        "expressions": {"awake": "Eyes wide open."},
    }


def invoke(root, pose, mode, *, check=True):
    (root / "recipe.json").write_text(json.dumps(pose))
    args = ["node", str(CLI), mode, "--recipe", "recipe.json", "--work-dir", "work"]
    if mode == "build":
        args.extend(["--output", "pack"])
    return subprocess.run(args, cwd=root, capture_output=True, text=True, check=check)


def test_register_preserves_canvas_hidden_rgb_and_alpha(tmp_path, pose):
    invoke(tmp_path, pose, "prepare")
    work = tmp_path / "work"
    assert Image.open(work / "reference.png").size == (18, 18)
    assert pose["expressions"]["awake"] in (work / "prompts/awake.txt").read_text()
    edit = Image.new("RGBA", (9, 9), (210, 99, 17, 255))
    edit.putpixel((5, 4), (1, 2, 3, 0))
    edit.save(work / "edits/awake.png")
    counts = json.loads(invoke(tmp_path, pose, "build").stdout)
    original = Image.open(pose["source"])
    result = Image.open(tmp_path / "pack/awake.png")
    assert result.size == original.size
    for y in range(original.height):
        for x in range(original.width):
            old = original.getpixel((x, y))
            if 4 <= x <= 10 and 3 <= y <= 9 and (x, y) not in {(7, 5), (8, 6)}:
                assert result.getpixel((x, y)) == (210, 99, 17, old[3])
            else:
                assert result.getpixel((x, y)) == old
    assert counts == {"awake": 47}
    assert json.loads(invoke(tmp_path, pose, "build").stdout) == counts


def test_missing_edits_and_conflicts_do_not_publish_partial_pack(tmp_path, pose):
    pose["expressions"]["smile"] = "A small smile."
    invoke(tmp_path, pose, "prepare")
    edits = tmp_path / "work/edits"
    Image.new("RGB", (18, 18), "red").save(edits / "awake.png")
    assert invoke(tmp_path, pose, "build", check=False).returncode
    assert not (tmp_path / "pack").exists()
    Image.new("RGB", (18, 18), "blue").save(edits / "smile.png")
    output = tmp_path / "pack"
    output.mkdir()
    (output / "smile.png").write_bytes(b"existing artwork")
    assert "Existing artwork differs" in invoke(tmp_path, pose, "build", check=False).stderr
    assert not (output / "awake.png").exists()
    assert (output / "smile.png").read_bytes() == b"existing artwork"


def test_new_pose_can_be_measured_before_drawing_masks(tmp_path, pose):
    regions = pose.pop("regions")
    invoke(tmp_path, pose, "prepare")
    assert not (tmp_path / "work/mask.png").exists()
    assert "Mark the eye" in invoke(tmp_path, pose, "build", check=False).stderr
    pose["regions"] = regions
    invoke(tmp_path, pose, "prepare")
    assert Image.open(tmp_path / "work/mask.png").size == (18, 18)
    Image.new("RGB", (8, 12), "red").save(tmp_path / "work/edits/awake.png")
    assert "square face edit" in invoke(tmp_path, pose, "build", check=False).stderr
    pose["crop"]["x"] += 1
    assert "prepared face differs" in invoke(tmp_path, pose, "build", check=False).stderr


def test_init_and_build_only_the_new_expression_in_an_existing_pack(tmp_path, pose):
    recipe = tmp_path / "new.json"
    output = tmp_path / "published"
    args = ["node", str(CLI), "init", "--source", pose["source"], "--crop", "3,2,9",
            "--speaker-id", "another_actor", "--recipe", str(recipe), "--output", str(output)]
    subprocess.run(args, check=True, capture_output=True)
    template = json.loads(recipe.read_text())
    assert template["speakerId"] == "another_actor"
    assert set(template["expressions"]) == {"pout", "glance", "smile"}
    assert template["crop"] == pose["crop"]
    template.update(regions=pose["regions"], referenceSize=18)
    recipe.write_text(json.dumps(template))
    assert subprocess.run(args, capture_output=True).returncode != 0
    assert json.loads(recipe.read_text()) == template
    work = tmp_path / "fresh-work"
    common = ["--recipe", str(recipe), "--work-dir", str(work)]
    subprocess.run(["node", str(CLI), "prepare", *common], check=True, capture_output=True)
    output.mkdir()
    existing = Image.new("RGB", (17, 15), "gray")
    existing.save(output / "pout.png")
    before = (output / "pout.png").read_bytes()
    Image.new("RGB", (9, 9), "white").save(work / "edits/smile.png")
    subprocess.run(["node", str(CLI), "build", *common, "--only", "smile"], check=True, capture_output=True)
    assert (output / "pout.png").read_bytes() == before
    assert not (output / "glance.png").exists()
    assert Image.open(output / "smile.png").size == (17, 15)
