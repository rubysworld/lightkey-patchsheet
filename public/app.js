(() => {
  const dropZone = document.getElementById('drop-zone');
  const fileInput = document.getElementById('file-input');
  const results = document.getElementById('results');
  const errorEl = document.getElementById('error');
  const patchBody = document.getElementById('patch-body');
  const fixtureCount = document.getElementById('fixture-count');
  const csvBtn = document.getElementById('csv-btn');
  const copyBtn = document.getElementById('copy-btn');

  let currentFixtures = [];
  let currentFilename = '';

  // --- Drop zone handlers ---
  dropZone.addEventListener('click', () => fileInput.click());
  dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('dragover'); });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
  dropZone.addEventListener('drop', e => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  });
  fileInput.addEventListener('change', e => {
    if (e.target.files[0]) handleFile(e.target.files[0]);
  });

  async function handleFile(file) {
    currentFilename = file.name.replace(/\.[^.]+$/, '');
    errorEl.classList.add('hidden');
    results.classList.add('hidden');

    try {
      const arrayBuffer = await file.arrayBuffer();
      const plist = BPList.parse(arrayBuffer);
      currentFixtures = parseLightkeyShow(plist);
      renderTable(currentFixtures);
      results.classList.remove('hidden');
    } catch (err) {
      errorEl.textContent = `Error: ${err.message}`;
      errorEl.classList.remove('hidden');
      console.error(err);
    }
  }

  // --- NSKeyedArchive helpers ---
  function uidVal(v) {
    if (v && typeof v === 'object' && 'UID' in v) return v.UID;
    return null;
  }

  function resolve(objects, v) {
    const idx = uidVal(v);
    if (idx !== null && idx > 0 && idx < objects.length) return objects[idx];
    return v;
  }

  function getClassName(objects, obj) {
    if (!obj || typeof obj !== 'object' || !('$class' in obj)) return null;
    const cls = resolve(objects, obj['$class']);
    return (cls && typeof cls === 'object') ? cls['$classname'] || null : null;
  }

  function nsArray(objects, obj) {
    if (!obj || typeof obj !== 'object') return [];
    const items = obj['NS.objects'] || [];
    return items.map(item => resolve(objects, item));
  }

  function bytesEqual(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  function bytesKey(bytes) {
    if (!bytes) return null;
    // Convert to hex string for use as map key
    return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  // --- Main parser (port of Python logic) ---
  function parseLightkeyShow(plist) {
    const objects = plist['$objects'];
    if (!objects) throw new Error('Not an NSKeyedArchive file (no $objects)');

    // Index fixture profiles by UUID bytes
    const fixtureProfiles = new Map(); // hex(uuid_bytes) -> profile info

    for (let i = 0; i < objects.length; i++) {
      const obj = objects[i];
      const cls = getClassName(objects, obj);

      if (cls === 'LXFixtureProfile') {
        const name = resolve(objects, obj.name);
        const mfr = resolve(objects, obj.manufacturer);
        const uuidObj = resolve(objects, obj.UUID);
        const uuidBytes = (uuidObj && typeof uuidObj === 'object') ? uuidObj['NS.uuidbytes'] : null;

        // Parse personalities
        const personalitiesObj = resolve(objects, obj.personalities);
        const personalityList = [];
        for (const p of nsArray(objects, personalitiesObj)) {
          if (p && typeof p === 'object' && 'footprint' in p) {
            const pName = resolve(objects, p.name);
            personalityList.push({
              name: typeof pName === 'string' ? pName : '',
              footprint: p.footprint || 0,
            });
          }
        }

        const key = bytesKey(uuidBytes);
        if (key) {
          fixtureProfiles.set(key, {
            name: typeof name === 'string' ? name : 'Unknown',
            manufacturer: typeof mfr === 'string' ? mfr : '',
            personalities: personalityList,
          });
        }
      }
    }

    // Index universes: object index -> universe number
    const universeMap = new Map();
    for (let i = 0; i < objects.length; i++) {
      if (getClassName(objects, objects[i]) === 'LXDMXUniverse') {
        universeMap.set(i, objects[i].index || 0);
      }
    }

    // Extract fixtures
    const fixtures = [];
    for (let i = 0; i < objects.length; i++) {
      const obj = objects[i];
      if (getClassName(objects, obj) !== 'LXDMXFixture') continue;

      const address = obj.address || 0;
      const personalityIndex = obj.personalityIndex || 0;
      const shortName = resolve(objects, obj.shortName);

      // Universe
      const universeUid = uidVal(obj.universe);
      const universeNum = universeMap.get(universeUid) || 0;

      // Profile
      const profileUuidObj = resolve(objects, obj.fixtureProfileUUID);
      const profileUuidBytes = (profileUuidObj && typeof profileUuidObj === 'object')
        ? profileUuidObj['NS.uuidbytes'] : null;
      const profileKey = bytesKey(profileUuidBytes);
      const profile = fixtureProfiles.get(profileKey) || {};

      // Channel count from personality
      let channelCount = 0;
      const personalities = profile.personalities || [];
      if (personalities.length > 0) {
        const idx = personalityIndex - 1; // 1-based
        if (idx >= 0 && idx < personalities.length) {
          channelCount = personalities[idx].footprint || 0;
        } else {
          channelCount = personalities[0].footprint || 0;
        }
      }

      fixtures.push({
        universe: universeNum,
        address: address + 1, // 0-based -> 1-based DMX
        name: typeof shortName === 'string' ? shortName : '',
        fixtureType: profile.name || 'Unknown',
        manufacturer: profile.manufacturer || '',
        channels: channelCount,
      });
    }

    fixtures.sort((a, b) => a.universe - b.universe || a.address - b.address);
    return fixtures;
  }

  // --- Render ---
  function renderTable(fixtures) {
    fixtureCount.textContent = `${fixtures.length} fixture${fixtures.length !== 1 ? 's' : ''}`;
    patchBody.innerHTML = '';
    for (const f of fixtures) {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${f.universe}</td>
        <td>${f.address}</td>
        <td>${esc(f.name)}</td>
        <td>${esc(f.fixtureType)}</td>
        <td>${esc(f.manufacturer)}</td>
        <td>${f.channels}</td>
      `;
      patchBody.appendChild(tr);
    }
  }

  function esc(s) {
    const d = document.createElement('div');
    d.textContent = s;
    return d.innerHTML;
  }

  // --- CSV ---
  function toCSV(fixtures) {
    const header = 'Universe,Address,Name,Fixture Type,Manufacturer,Channels';
    const rows = fixtures.map(f =>
      [f.universe, f.address, csvField(f.name), csvField(f.fixtureType), csvField(f.manufacturer), f.channels].join(',')
    );
    return [header, ...rows].join('\n');
  }

  function csvField(s) {
    if (/[,"\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  csvBtn.addEventListener('click', () => {
    const csv = toCSV(currentFixtures);
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentFilename || 'patch-sheet'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  });

  function toTSV(fixtures) {
    const header = ['Universe', 'Address', 'Name', 'Fixture Type', 'Manufacturer', 'Channels'].join('\t');
    const rows = fixtures.map(f =>
      [f.universe, f.address, f.name, f.fixtureType, f.manufacturer, f.channels].join('\t')
    );
    return [header, ...rows].join('\n');
  }

  copyBtn.addEventListener('click', () => {
    const tsv = toTSV(currentFixtures);
    navigator.clipboard.writeText(tsv).then(() => {
      copyBtn.textContent = '✅ Copied!';
      setTimeout(() => { copyBtn.textContent = '📋 Copy to Sheets'; }, 2000);
    });
  });
})();
