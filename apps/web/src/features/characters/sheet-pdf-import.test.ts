import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { mapSheetFields, readSheetPdf, splitClassLevel } from './sheet-pdf-import';

describe('character sheet PDF import', () => {
  it('maps the classic fillable 5E sheet field names', () => {
    expect(
      mapSheetFields({
        CharacterName: 'Brakka Stonefist',
        ClassLevel: 'Fighter 3',
        'Race ': 'Dwarf',
        Background: 'Soldier',
        STR: '17',
        STRmod: '+3',
        DEX: '12',
        CON: '16',
        INT: '8',
        WIS: '13',
        CHA: '10',
        AC: '18',
        Speed: '25 ft.',
        HPMax: '31',
        HPCurrent: '40', // more than max: clamped
        HPTemp: '',
        Backstory: 'Raised in the mines.',
        Age: '87',
        Height: '4\'5"',
        Eyes: 'Grey',
        PlayerName: 'Not the character name',
      }),
    ).toEqual({
      name: 'Brakka Stonefist',
      classLabel: 'Fighter',
      level: 3,
      speciesLabel: 'Dwarf',
      backgroundLabel: 'Soldier',
      abilityScores: { str: 17, dex: 12, con: 16, int: 8, wis: 13, cha: 10 },
      armorClass: 18,
      speed: { walk: 25 },
      hpMax: 31,
      hpCurrent: 31,
      backstory: 'Raised in the mines.',
      appearance: 'Age: 87, Height: 4\'5", Eyes: Grey',
    });
  });

  it('maps builder-export style names (upper case, spaces, multiclass)', () => {
    const v = mapSheetFields({
      'CLASS  LEVEL': 'Rogue 3 / Fighter 1',
      RACE: 'Wood Elf',
      BACKGROUND: 'Criminal',
      MaxHP: '27',
      CurrentHP: '19',
      TempHP: '5',
      'Armor Class': '15',
      SIZE: 'Medium',
      Strength: '10',
    });
    expect(v).toMatchObject({
      classLabel: 'Rogue 3 / Fighter 1',
      level: 4,
      speciesLabel: 'Wood Elf',
      hpMax: 27,
      hpCurrent: 19,
      tempHp: 5,
      armorClass: 15,
      size: 'medium',
      abilityScores: { str: 10 },
    });
  });

  it('ignores nonsense and empty values', () => {
    expect(mapSheetFields({ STR: 'eighteen', AC: '', HPMax: '0', ClassLevel: '' })).toEqual({});
    expect(splitClassLevel('Wizard')).toEqual({ classLabel: 'Wizard', level: null });
    expect(splitClassLevel('Cleric level 5')).toEqual({ classLabel: 'Cleric', level: 5 });
  });

  it('reads a real fillable PDF; a flat PDF yields nothing', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage();
    const form = doc.getForm();
    const add = (name: string, text: string, y: number) => {
      const f = form.createTextField(name);
      f.setText(text);
      f.addToPage(page, { x: 20, y, width: 200, height: 20 });
    };
    add('CharacterName', 'Wren', 700);
    add('ClassLevel', 'Ranger 2', 670);
    add('DEX', '16', 640);
    add('HPMax', '20', 610);
    const filled = await readSheetPdf(new Blob([(await doc.save()).slice()]));
    expect(filled.fieldCount).toBe(4);
    expect(filled.values).toEqual({
      name: 'Wren',
      classLabel: 'Ranger',
      level: 2,
      abilityScores: { dex: 16 },
      hpMax: 20,
    });

    const flat = await PDFDocument.create();
    flat.addPage();
    const none = await readSheetPdf(new Blob([(await flat.save()).slice()]));
    expect(none).toEqual({ fieldCount: 0, values: {} });
  });
});
