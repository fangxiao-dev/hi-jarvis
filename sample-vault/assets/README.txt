附件放这里。任务的 links 存「相对 vault 根」的路径（例如 assets/README.txt），
由 GET /api/asset?path=assets/README.txt 提供；路径越出 vault（.. / 绝对路径 / 符号链接）一律 403。
