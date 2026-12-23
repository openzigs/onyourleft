// SPDX-License-Identifier: Apache-2.0

/**
 * The limits a GPX or TCX document is read within: its length, the attributes
 * of one start tag, and the laps a decoded activity lists. Each is reached
 * through the decoders a caller uses, with the real limit.
 */

import { describe, expect, it } from 'vitest';

import { decodeGpxRoute, gpxRouteLengthMetres } from '../route/gpx-route';
import { decodeTcxRoute } from '../route/tcx-route';
import { ActivityXmlError } from './errors';
import { decodeGpx } from './gpx';
import { MAXIMUM_ATTRIBUTES, MAXIMUM_XML_DOCUMENT_BYTES, parseXml } from './parse';
import { decodeTcx } from './tcx';
import { MAXIMUM_XML_LAPS, trackPointsOf } from './track';

function refusal(read: () => unknown): ActivityXmlError {
  try {
    read();
  } catch (cause) {
    if (cause instanceof ActivityXmlError) return cause;
    throw cause;
  }
  throw new Error('the document was read, and it was not supposed to be');
}

const READERS: readonly [string, (text: string) => unknown][] = [
  ['parseXml', (text) => parseXml(text, {})],
  ['decodeGpx', decodeGpx],
  ['decodeGpxRoute', (text) => decodeGpxRoute(text)],
  ['gpxRouteLengthMetres', gpxRouteLengthMetres],
  ['decodeTcx', decodeTcx],
  ['decodeTcxRoute', (text) => decodeTcxRoute(text)],
];

describe('the longest document read', () => {
  // One character over, and beginning with a declaration every reader refuses
  // for itself: the size is what is said, so nothing of the text was read.
  const DECLARATION = '<!DOCTYPE gpx>';
  const over = DECLARATION + ' '.repeat(MAXIMUM_XML_DOCUMENT_BYTES + 1 - DECLARATION.length);

  it.each(READERS)(
    'is the same for %s: one character more is refused by its length',
    (_n, read) => {
      expect(over).toHaveLength(MAXIMUM_XML_DOCUMENT_BYTES + 1);
      const error = refusal(() => read(over));
      expect(error.code).toBe('document-too-large');
      expect(error.characterOffset).toBe(0);
    },
  );

  it('is 128 MiB, and a document inside it is read for what it is', () => {
    expect(MAXIMUM_XML_DOCUMENT_BYTES).toBe(128 * 1024 * 1024);
    expect(refusal(() => decodeGpx('<!DOCTYPE gpx><gpx/>')).code).toBe('doctype-forbidden');
  });
});

describe('the most attributes one start tag carries', () => {
  const attributes = (count: number): string =>
    Array.from({ length: count }, (_, index) => `a${String(index)}="1"`).join(' ');

  it('reads a tag with exactly that many', () => {
    let seen = 0;
    parseXml(`<gpx ${attributes(MAXIMUM_ATTRIBUTES)}/>`, {
      startElement(element) {
        seen = element.attributes.length;
      },
    });
    expect(seen).toBe(MAXIMUM_ATTRIBUTES);
  });

  it.each(READERS)('is the same for %s: one more is refused, at the attribute', (_name, read) => {
    const text = `<gpx ${attributes(MAXIMUM_ATTRIBUTES + 1)}/>`;
    const error = refusal(() => read(text));
    expect(error.code).toBe('attribute-limit-exceeded');
    expect(error.characterOffset).toBe(text.indexOf(`a${String(MAXIMUM_ATTRIBUTES)}=`));
  });

  it('counts namespace declarations with the rest', () => {
    const declarations = Array.from(
      { length: MAXIMUM_ATTRIBUTES + 1 },
      (_, index) => `xmlns:p${String(index)}="u"`,
    ).join(' ');
    expect(refusal(() => decodeGpx(`<gpx ${declarations}/>`)).code).toBe(
      'attribute-limit-exceeded',
    );
  });

  it('is far above what either format writes', () => {
    expect(MAXIMUM_ATTRIBUTES).toBe(256);
  });
});

describe('the most laps a decoded activity lists', () => {
  const OVER = MAXIMUM_XML_LAPS + 3;
  const point = (longitude: string): string => `<trkpt lat="0.5" lon="${longitude}"/>`;

  it('keeps every point of a GPX with more segments, the later ones in the last lap', () => {
    const text =
      `<gpx><trk><trkseg>${point('0.5')}</trkseg>` +
      '<trkseg/>'.repeat(MAXIMUM_XML_LAPS - 2) +
      `<trkseg>${point('0.501')}</trkseg><trkseg>${point('0.502')}${point('0.503')}</trkseg>` +
      '</trk></gpx>';
    const { activity, faults } = decodeGpx(text);
    expect(activity.laps).toHaveLength(MAXIMUM_XML_LAPS);
    expect(trackPointsOf(activity).map((each) => each.position?.longitude)).toEqual([
      0.5, 0.501, 0.502, 0.503,
    ]);
    expect(activity.laps.at(-1)?.points).toHaveLength(3);
    expect(faults.map((fault) => fault.code)).toEqual(['too-many-laps']);
    // The first segment past the limit is where the fault is.
    expect(faults[0]?.characterOffset).toBe(text.indexOf(`<trkseg>${point('0.502')}`));
  });

  it('lists exactly that many with no fault', () => {
    const { activity, faults } = decodeGpx(
      `<gpx><trk>${'<trkseg/>'.repeat(MAXIMUM_XML_LAPS)}</trk></gpx>`,
    );
    expect(activity.laps).toHaveLength(MAXIMUM_XML_LAPS);
    expect(faults).toEqual([]);
  });

  it('holds a GPX’s <rte> elements to the same number', () => {
    const { activity, faults } = decodeGpx(`<gpx>${'<rte/>'.repeat(OVER)}</gpx>`);
    expect(activity.laps).toHaveLength(MAXIMUM_XML_LAPS);
    expect(faults.map((fault) => fault.code)).toEqual(['too-many-laps']);
  });

  it('keeps every point of a TCX with more laps, the later ones in the last lap', () => {
    const trackpoint = (metres: number): string =>
      `<Trackpoint><DistanceMeters>${String(metres)}</DistanceMeters></Trackpoint>`;
    const { activity, faults } = decodeTcx(
      '<TrainingCenterDatabase><Activities><Activity Sport="Biking">' +
        `<Lap><Track>${trackpoint(1)}</Track></Lap>` +
        '<Lap/>'.repeat(MAXIMUM_XML_LAPS - 2) +
        `<Lap><Track>${trackpoint(2)}</Track></Lap><Lap><Track>${trackpoint(3)}</Track></Lap>` +
        '</Activity></Activities></TrainingCenterDatabase>',
    );
    expect(activity.laps).toHaveLength(MAXIMUM_XML_LAPS);
    expect(trackPointsOf(activity).map((each) => each.distance)).toEqual([1, 2, 3]);
    expect(activity.laps.at(-1)?.points).toHaveLength(2);
    expect(faults.map((fault) => fault.code)).toEqual(['too-many-laps']);
  });

  it('is ten times the most laps an import shows', () => {
    expect(MAXIMUM_XML_LAPS).toBe(100_000);
  });
});

describe('text with references in it', () => {
  it('is read to the same characters however many there are', () => {
    let text = '';
    parseXml(`<a>${'x&amp;&#65;'.repeat(5_000)}&lt;</a>`, {
      text(value) {
        text += value;
      },
    });
    expect(text).toBe(`${'x&A'.repeat(5_000)}<`);
  });
});
