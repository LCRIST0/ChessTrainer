// Opening guides bundled with the app. Written and maintained by the lead;
// one file per guide. The library in src/guides loads this module lazily.
import type { OpeningGuide } from '@/core/types';
import { caroKannBlack } from './caro-kann-black';
import { frenchBlack } from './french-black';
import { italianWhite } from './italian-white';
import { londonWhite } from './london-white';
import { qgdBlack } from './qgd-black';
import { queensGambitWhite } from './queens-gambit-white';
import { sicilianBlack } from './sicilian-black';
import { slavBlack } from './slav-black';

export const GUIDES: OpeningGuide[] = [
  italianWhite,
  queensGambitWhite,
  londonWhite,
  caroKannBlack,
  frenchBlack,
  sicilianBlack,
  qgdBlack,
  slavBlack,
];
