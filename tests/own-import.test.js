import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { parseKml, parseCsv, readImportFile, readSharedPlaces, planImport, countByCity, MAX_FILE_BYTES, MAX_LINKS } from '../js/modules/own-import.js';
import { findMapsLinks, isListLink, readSharedPlace, createOwnStore, MAX_PLACES } from '../js/modules/own-places.js';

const bytes = (text) => new TextEncoder().encode(text);
const KML = `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Mi mapa</name>
<Placemark><name><![CDATA[Cafe & Té]]></name><Point><coordinates>
  135.4903,34.6601,0
</coordinates></Point></Placemark>
<Placemark><name>一蘭 &amp; co</name><Point><coordinates>139.7,35.69</coordinates></Point></Placemark>
<Placemark><name>Ruta</name><LineString><coordinates>139.7,35.69,0 139.8,35.7,0</coordinates></LineString></Placemark></Document></kml>`;

/** A zip with one deflated entry per file, as KMZ and Takeout are. */
function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text));
    const file = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(Buffer.byteLength(text), 22); local.writeUInt16LE(file.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(Buffer.byteLength(text), 24); entry.writeUInt16LE(file.length, 28); entry.writeUInt32LE(offset, 42);
    locals.push(local, file, data);
    central.push(entry, file);
    offset += 30 + file.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

test('KML and KMZ: only points, with their names, longitude first', async () => {
  assert.deepEqual(parseKml(KML), [{ name: 'Cafe & Té', lat: 34.6601, lng: 135.4903 }, { name: '一蘭 & co', lat: 35.69, lng: 139.7 }]);
  for (const file of [bytes(KML), zip({ 'doc.kml': KML, 'images/icon.png': 'x' })]) {
    const found = await readImportFile(file);
    assert.deepEqual(found.places.map((place) => place.name), ['Cafe & Té', '一蘭 & co']);
    assert.equal(found.unplaced.length, 0);
  }
});

test('Takeout GeoJSON: both shapes; a place at 0,0 takes the position of its address or is reported', async () => {
  const feature = (coordinates, properties) => ({ type: 'Feature', geometry: { type: 'Point', coordinates }, properties });
  const found = await readImportFile(bytes(JSON.stringify({ type: 'FeatureCollection', features: [
    feature([135.5, 34.67], { location: { name: 'Nuevo', address: 'Osaka' }, google_maps_url: 'http://maps.google.com/?cid=123' }),
    feature([135.76, 35.01], { Title: 'Antiguo' }),
    feature([0, 0], { google_maps_url: 'http://maps.google.com/?q=35.0,135.7', location: { name: 'Por enlace' } }),
    feature([0, 0], { location: { name: 'Perdido' } })
  ] })));
  assert.deepEqual(found.places.map((place) => [place.name, place.lat, place.lng, place.url]), [
    ['Nuevo', 34.67, 135.5, 'https://maps.google.com/?cid=123'], ['Antiguo', 35.01, 135.76, null], ['Por enlace', 35, 135.7, 'https://maps.google.com/?q=35.0,135.7']]);
  assert.deepEqual(found.unplaced, [{ name: 'Perdido', url: null }]);
});

test('Takeout CSV: header in any language, description above it; without coordinates it says so', async () => {
  const noCoords = '﻿Título,Nota,URL,Comentario\n,,,\n"Mizuno, Dotonbori","rico ""de verdad""",https://www.google.com/maps/place/Mizuno/data=!4m2!3m1!1s0x1:0x2,\n';
  assert.deepEqual(await readImportFile(bytes(noCoords)), { ok: false, reason: 'noneplaced', count: 1 });
  const pin = 'Mi lista de Japón\n\nTitle,Note,URL\nPin,,"https://www.google.com/maps/search/35.01,135.76"\nSin posición,,https://www.google.com/maps/place/X/data=!4m2\n';
  const found = await readImportFile(zip({ 'Takeout/Saved/Japón.csv': pin, 'Takeout/otra.json': '{"a":1}' }));
  assert.deepEqual(found.places.map((place) => [place.name, place.lat]), [['Pin', 35.01]]);
  assert.deepEqual(found.unplaced.map((item) => item.name), ['Sin posición']);
  assert.deepEqual(parseCsv('nombre;latitud;longitud\nA;34,5;135,5'), [{ name: 'A', url: null, lat: 34.5, lng: 135.5 }]);
});

test('files that cannot be used say why', async () => {
  assert.equal((await readImportFile(bytes('hola'))).reason, 'badfile');
  assert.equal((await readImportFile(bytes('PK rota'))).reason, 'badfile');
  assert.equal((await readImportFile(bytes('<kml><Document/></kml>'))).reason, 'empty');
  assert.equal((await readImportFile(bytes('<kml><NetworkLink><Link/></NetworkLink></kml>'))).reason, 'networklink');
  assert.equal((await readImportFile(new Uint8Array(MAX_FILE_BYTES + 1))).reason, 'toobig');
});

test('several links are found even when a one-line field glued them; the same link counts once', () => {
  const a = 'https://maps.app.goo.gl/aaaaaaaa';
  const b = 'https://maps.app.goo.gl/bbbbbbbb';
  assert.deepEqual(findMapsLinks(`Uno ${a}?g_st=ic${b}\n${a}`).map((link) => link.url), [a, `${b}`]);
});

test('several links are read one by one; the ones without position are listed', async () => {
  const links = Array.from({ length: MAX_LINKS + 2 }, (_, i) => ({ url: `https://maps.app.goo.gl/link${i}` }));
  const progress = [];
  const found = await readSharedPlaces(links, { onProgress: (n) => progress.push(n), wait: async () => {}, read: async (url) => (url.endsWith('link1') ? { ok: false, reason: 'noposition' } : { ok: true, name: url.slice(-5), lat: 34.6, lng: 135.5 }) });
  assert.equal(found.places.length, MAX_LINKS - 1);
  assert.deepEqual(found.unplaced, [{ name: 'Enlace 2', url: 'https://maps.app.goo.gl/link1' }]);
  assert.equal(found.left, 2);
  assert.equal(progress.length, MAX_LINKS);
  assert.deepEqual(await readSharedPlaces(links.slice(0, 2), { wait: async () => {}, read: async () => ({ ok: false, reason: 'offline' }) }), { ok: false, reason: 'offline' });
});

test('a shared list link says it is a list', async () => {
  const list = 'https://www.google.com/maps/@/data=!3m1!4b1!4m3!11m2!2sAbCdEfGhIjKlMnOp!3e3';
  assert.equal(isListLink(list), true);
  assert.equal(isListLink('https://www.google.com/maps/place/A/data=!3d34.6!4d135.5'), false);
  assert.equal((await readSharedPlace(list)).reason, 'sharedlist');
});

test('the plan sets each city, leaves repeated and far places unticked; saving is one write up to the limit', () => {
  const cities = [{ id: 'tokyo', name: 'Tokio', center: [35.69, 139.77] }, { id: 'osaka', name: 'Osaka', center: [34.675, 135.505] }];
  const here = { name: 'A', lat: 34.67, lng: 135.5 };
  const rows = planImport([here, here, { name: 'B', lat: 35.7, lng: 139.7 }, { name: 'Madrid', lat: 40.4, lng: -3.7 }], [], cities);
  assert.deepEqual(rows.map((row) => row.status), ['new', 'repeated', 'new', 'far']);
  assert.equal(countByCity(['Tokio', 'Osaka', 'Osaka']), '2 en Osaka y 1 en Tokio');
  const data = new Map();
  let writes = 0;
  const store = createOwnStore({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { writes += 1; data.set(k, v); } });
  const many = Array.from({ length: MAX_PLACES + 3 }, (_, i) => ({ city: 'osaka', name: `P${i}`, lat: 34 + i / 1000, lng: 135.5 }));
  const result = store.addMany(many);
  assert.deepEqual([result.added.length, result.full, writes], [MAX_PLACES, 3, 1]);
  assert.equal(new Set(store.all().map((entry) => entry.id)).size, MAX_PLACES);
  assert.deepEqual(store.forCity('osaka').slice(0, 2).map((entry) => entry.name), ['P0', 'P1']);
});
