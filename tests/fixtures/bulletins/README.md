# Bulletin fixtures

ILLUSTRATIVE texts written by the team in the style of HPSDMA State Emergency Operation Centre situation
reports. They are **not** real reports. Replace or extend them with real SEOC report excerpts when available.

Each `<name>.txt` has a matching `<name>.expected.json`: the road ids (from the `himachal_dec18` catalogue)
that a correct extraction should mark `blocked` or `open`. `scripts/eval_bulletins.py` scores Bedrock against them.
