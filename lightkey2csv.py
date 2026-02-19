#!/usr/bin/env python3
"""
lightkey2csv.py - Convert Lightkey show files to CSV patch sheets.

Reads a Lightkey .plist/.lk show file (NSKeyedArchive format) and extracts
all patched fixtures with their DMX address, universe, name/label, fixture
type, manufacturer, and channel count. Outputs a sorted CSV patch sheet.

Usage:
    python3 lightkey2csv.py <show_file> [output.csv]

If no output file is specified, prints to stdout.
"""

import plistlib
import csv
import sys


def uid_val(v):
    """Extract index from a plistlib.UID or CF$UID dict."""
    if isinstance(v, plistlib.UID):
        return int(v)
    if isinstance(v, dict) and "CF$UID" in v:
        return v["CF$UID"]
    return None


def resolve(objects, v):
    """Resolve a UID reference to the actual object."""
    idx = uid_val(v)
    if idx is not None and 0 < idx < len(objects):
        return objects[idx]
    return v


def get_class_name(objects, obj):
    """Get the class name for an archived object."""
    if not isinstance(obj, dict) or "$class" not in obj:
        return None
    cls_obj = resolve(objects, obj["$class"])
    if isinstance(cls_obj, dict):
        return cls_obj.get("$classname")
    return None


def ns_array(objects, obj):
    """Get items from an NSArray/NSMutableArray archived object."""
    if not isinstance(obj, dict):
        return []
    items = obj.get("NS.objects", [])
    return [resolve(objects, item) for item in items]


def parse_lightkey_show(filepath):
    """Parse a Lightkey show file and extract fixture patch data."""
    with open(filepath, "rb") as f:
        plist = plistlib.load(f)

    objects = plist["$objects"]

    # Index fixture profiles by UUID bytes
    fixture_profiles = {}  # uuid_bytes -> profile info

    for i, obj in enumerate(objects):
        cls = get_class_name(objects, obj)

        if cls == "LXFixtureProfile":
            name = resolve(objects, obj.get("name", ""))
            mfr = resolve(objects, obj.get("manufacturer", ""))
            uuid_obj = resolve(objects, obj.get("UUID", ""))
            uuid_bytes = uuid_obj.get("NS.uuidbytes") if isinstance(uuid_obj, dict) else None

            # Parse personalities for footprint/channel count
            personalities_obj = resolve(objects, obj.get("personalities", ""))
            personality_list = []
            for p in ns_array(objects, personalities_obj):
                if isinstance(p, dict) and "footprint" in p:
                    p_name = resolve(objects, p.get("name", ""))
                    personality_list.append({
                        "name": p_name if isinstance(p_name, str) else "",
                        "footprint": p.get("footprint", 0),
                    })

            info = {
                "name": name if isinstance(name, str) else "Unknown",
                "manufacturer": mfr if isinstance(mfr, str) else "",
                "personalities": personality_list,
            }

            if uuid_bytes:
                fixture_profiles[uuid_bytes] = info

    # Index universes by their object index
    universe_map = {}  # object index -> universe number
    for i, obj in enumerate(objects):
        if get_class_name(objects, obj) == "LXDMXUniverse":
            universe_map[i] = obj.get("index", 0)

    # Extract fixtures
    fixtures = []
    for i, obj in enumerate(objects):
        if get_class_name(objects, obj) != "LXDMXFixture":
            continue

        address = obj.get("address", 0)
        personality_index = obj.get("personalityIndex", 0)

        short_name = resolve(objects, obj.get("shortName", ""))
        if not isinstance(short_name, str):
            short_name = ""

        # Universe
        universe_idx = uid_val(obj.get("universe"))
        universe_num = universe_map.get(universe_idx, 0)

        # Profile
        profile_uuid_obj = resolve(objects, obj.get("fixtureProfileUUID", ""))
        profile_uuid_bytes = profile_uuid_obj.get("NS.uuidbytes") if isinstance(profile_uuid_obj, dict) else None

        profile = fixture_profiles.get(profile_uuid_bytes, {})
        fixture_type = profile.get("name", "Unknown")
        manufacturer = profile.get("manufacturer", "")

        # Channel count from personality
        channel_count = 0
        plist_personalities = profile.get("personalities", [])
        if plist_personalities:
            idx = personality_index - 1  # 1-based
            if 0 <= idx < len(plist_personalities):
                channel_count = plist_personalities[idx].get("footprint", 0)
            else:
                channel_count = plist_personalities[0].get("footprint", 0)

        fixtures.append({
            "universe": universe_num,
            "address": address + 1,  # 0-based internal -> 1-based DMX
            "name": short_name,
            "fixture_type": fixture_type,
            "manufacturer": manufacturer,
            "channels": channel_count,
        })

    fixtures.sort(key=lambda f: (f["universe"], f["address"]))
    return fixtures


def write_csv(fixtures, output=None):
    """Write fixtures to CSV."""
    fieldnames = ["Universe", "Address", "Name", "Fixture Type", "Manufacturer", "Channels"]
    out = open(output, "w", newline="") if output else sys.stdout
    writer = csv.DictWriter(out, fieldnames=fieldnames)
    writer.writeheader()
    for fix in fixtures:
        writer.writerow({
            "Universe": fix["universe"],
            "Address": fix["address"],
            "Name": fix["name"],
            "Fixture Type": fix["fixture_type"],
            "Manufacturer": fix["manufacturer"],
            "Channels": fix["channels"],
        })
    if output:
        out.close()


def main():
    if len(sys.argv) < 2:
        print(f"Usage: {sys.argv[0]} <show_file.plist|.lk> [output.csv]", file=sys.stderr)
        sys.exit(1)

    show_file = sys.argv[1]
    output_file = sys.argv[2] if len(sys.argv) > 2 else None

    fixtures = parse_lightkey_show(show_file)
    print(f"Found {len(fixtures)} fixtures", file=sys.stderr)
    write_csv(fixtures, output_file)

    if output_file:
        print(f"Wrote patch sheet to {output_file}", file=sys.stderr)


if __name__ == "__main__":
    main()
