"""Validate SocialDeck manifest, icons, CSP compliance, and zero-footprint rules."""

import json
import pathlib
import re
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent


def main() -> None:
    manifest = json.loads((ROOT / 'manifest.json').read_text(encoding='utf-8'))
    rules = json.loads((ROOT / 'rules/headers.json').read_text(encoding='utf-8'))

    assert manifest['manifest_version'] == 3, 'Expected MV3'
    desc_len = len(manifest['description'])
    assert desc_len <= 132, f'Description too long: {desc_len}'

    for forbidden in ('key', 'update_url', 'externally_connectable'):
        assert forbidden not in manifest, f'Forbidden manifest key present: {forbidden}'

    # Chrome creates _metadata/generated_indexed_rulesets when loaded unpacked,
    # whereas verified_contents.json / computed_hashes.json come from third-party CRX packages.
    for crx_meta in ('_metadata/verified_contents.json', '_metadata/computed_hashes.json'):
        assert not (ROOT / crx_meta).exists(), f'CRX signature metadata must not exist: {crx_meta}'

    for size_str, rel_path in manifest['icons'].items():
        img_path = ROOT / rel_path
        assert img_path.exists(), f'Missing icon file: {rel_path}'
        with Image.open(img_path) as im:
            expected = (int(size_str), int(size_str))
            assert im.size == expected, f'{rel_path} size {im.size} != {expected}'

    for size_str, rel_path in manifest['action']['default_icon'].items():
        assert (ROOT / rel_path).exists(), f'Missing action icon: {rel_path}'

    footprint_re = re.compile(r'koptan|fdhlbmiichbjjbhddfdfabblnaodnknn|ebbdbf9e', re.I)
    inline_script_re = re.compile(r'<script(?![^>]*\bsrc=)', re.I)
    inline_handler_re = re.compile(r'\bon(click|change|input|submit|load)=', re.I)
    then_chain_re = re.compile(r'\.then\s*\(')

    issues = []
    for path in ROOT.rglob('*'):
        if not path.is_file():
            continue
        if '.git' in path.parts or '_metadata' in path.parts or 'dist' in path.parts:
            continue
        if path.name == 'validate.py':
            continue
        if path.suffix in {'.js', '.mjs', '.html', '.css', '.json', '.md', '.ps1', '.py'}:
            text = path.read_text(encoding='utf-8', errors='ignore')
            if footprint_re.search(text):
                issues.append(f'Footprint found in {path}')
            if path.suffix == '.html':
                if inline_script_re.search(text):
                    issues.append(f'Inline <script> in {path}')
                if inline_handler_re.search(text):
                    issues.append(f'Inline event handler in {path}')
            if path.suffix == '.js' and then_chain_re.search(text):
                issues.append(f'.then() chain found in {path}')

    assert not issues, 'Validation issues:\n' + '\n'.join(issues)
    print(f'VALIDATED OK: MV3, {len(rules)} DNR rules, desc={desc_len} chars, 0 footprints, 0 CSP/then issues')


if __name__ == '__main__':
    main()
