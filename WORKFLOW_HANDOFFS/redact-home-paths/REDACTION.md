# Redaction of the agent-workflow-2-upgrade records (redact-home-paths S1)

On 2026-12-08 `rechain.py` (this folder) replaced the local template folder path with `<template>` and the repository path with `<repo>` in `WORKFLOW_HANDOFFS/agent-workflow-2-upgrade/`, then replaced every changed file's old sha256 with its new one wherever the folder cites it (owner decision: "Redact and re-chain everything"). The owner's approval of plan r2 (statement unchanged) was given on the original bytes, which stay in git history up to commit 1565e67; this table maps each original to its redacted file.

| File | Original sha256 | Redacted sha256 |
| --- | --- | --- |
| `brief.r1.json` | `7c0e1ab668db487946d15db9660f7429818330e701711b0e431eff29c3eaa5b7` | `1adf49fe014d85d812514d8b959e0cf6c74c2811f248d57886332576f00068bf` |
| `evidence/S1.AC1.r1.json` | `cb27abea096bcbc11c21c25f816c839a59d85c2b1a3055ea1b6789e87e68d551` | `b811f45000cfa23ee916b37648d2a459e01938d6a0b7aeee7cab8a435ca52f02` |
| `evidence/S2.AC2.r1.json` | `cfc03f34d8bc597a28c9154c180c86ecedea8e6a6d10278ca7555203ba0d1d24` | `4c423dbad9604a918b1062c2c4615e22ac4a846ba8febc567f9d4e9710fa141b` |
| `evidence/S3.AC3.r1.json` | `b571b60fa2b1a72f50e1bef2bef289a68af5036fc80579c87365ff694ed82523` | `bb0066721f5f95ba9d977761f9c388a42f046a6d0ce548a36854162ad559fe94` |
| `plan.r1.json` | `e8ae231b4ab98bbe2336204310dcaeaf60bcc3639fcca9cea6be5e910b77dfe8` | `63411eda0171411a59a410494db5ad8bf53ca6d886fa6863d12186bbc2d9dd10` |
| `plan.r2.approved.json` | `b80500ef973bb012edf853dc59cf0be023f075bb4323500f62d66d0380d1f153` | `4ad1388f16953e8166b6ceae5c33170cfde4769f552516ce1833494b6915f993` |
| `plan.r2.json` | `2a21010ea1e5f59498b7bd25875d4ea93bb2b71993e14e25d1cbc950e5f5f945` | `e657a73425235288e3adac41a8c8b43dc3f3ba5a35576c12a13dfa48b33cca6f` |
| `prompt.r1.json` | `44a34d150905d41b866370e5ae1ab5cd3ca42695bccc49bb299c58cb19ca4860` | `943031a16ee9685bc8ca7358215087a4ca4dacab33d2b52a24a198d3aa5b1287` |
| `report.S1.r1.json` | `bd823ecac9086acde6801a5b6f78a9a7ae8c8cf178ac99f13d4afc0172a22108` | `6eb2c36c1cf8b3acef09defc0748f2f745fab86ee569331f3a04643a6e4d1f79` |
| `report.S2.r1.json` | `b86c507c2b104e3509dbea60d37b42ee92361cfb715cb5525fda01a78b1a54fa` | `d9f1bac7214540c69ac95d94861c1c13bcc348a4d0c1c8794dab20778b5edb6a` |
| `report.S3.r1.json` | `b4ec056290ca4a136b73aa62548cdabf0c2727f7b8e775cbf51d491e57b81143` | `be4a2ab172adea7a224413576f6a9013ef73f0e946e8c3307754aa57c0c653cf` |
