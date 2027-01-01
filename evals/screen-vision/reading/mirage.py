"""같은 그림을 mirage 로 읽는다. 이 컴퓨터에서만 돌고 그림은 밖으로 나가지 않는다.

처음 한 번 모델(약 22MB)과 엔진(약 1MB)을 내려받는다. 리포 밖의 가상 환경에서 쓴다:
    python3 -m venv <폴더> && <폴더>/bin/pip install cactus-compute Pillow
    <폴더>/bin/python evals/screen-vision/reading/mirage.py <그림 폴더> <결과.json>

mirage 에 가장 유리하게 읽은 줄을 거르지 않고 그대로 적는다(QA Factory 는 점수 0.4 미만과 깨져 보이는 글을 버린다). 점수는 함께 남긴다.
"""
import json
import os
import sys
import time
from pathlib import Path

os.environ.setdefault("CACTUS_TELEMETRY", "0")  # 쓴 횟수를 만든 곳에 알리지 않게 한다


def main(folder: str, out: str, reps: int = 2) -> None:
    import cactus
    from PIL import Image

    started = time.perf_counter()
    model = cactus.Mirage()
    pictures = sorted(Path(folder).glob("*.??.png"))
    readings, first = [], None
    for rep in range(1, reps + 1):
        for file in pictures:
            screen, lang, _ = file.name.split(".")
            image = Image.open(file).convert("RGB")
            at = time.perf_counter()
            lines = model.describe(image, sections=["text"]).get("text", [])
            done = time.perf_counter()
            if first is None:
                first = done - started  # 모델을 읽어 들이는 시간까지
            reads = []
            for line in lines:
                left, top, right, bottom = line["bbox"]  # 천분율
                reads.append({"kind": "text", "text": str(line.get("string", "")), "x": (left + right) / 2000, "y": (top + bottom) / 2000, "score": line.get("score")})
            readings.append({"screen": screen, "lang": lang, "rep": rep, "ms": round((done - at) * 1000), "reads": reads})
    Path(out).write_text(json.dumps({"reader": "mirage", "firstMs": round((first or 0) * 1000), "readings": readings}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"화면 {len(pictures)}장을 {reps}번씩 읽음, 처음 준비까지 {first or 0:.1f}초 → {out}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
