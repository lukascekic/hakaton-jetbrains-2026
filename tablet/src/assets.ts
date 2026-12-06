// Every picture the booth screen uses, imported one by one so the build
// bundles each of them (no paths built from strings). Files stay in design/.
import jetbrains from '../../design/brand/jetbrains.svg';
import kotlin from '../../design/brand/Kotlin_icon.svg';
import idea from '../../design/brand/ide/IntelliJ_IDEA_icon.svg';
import pycharm from '../../design/brand/ide/PyCharm_icon.svg';
import webstorm from '../../design/brand/ide/WebStorm_icon.svg';
import goland from '../../design/brand/ide/GoLand_icon.svg';
import phpstorm from '../../design/brand/ide/PhpStorm_icon.svg';
import rubymine from '../../design/brand/ide/RubyMine_icon.svg';
import clion from '../../design/brand/ide/CLion_icon.svg';
import rider from '../../design/brand/ide/Rider_icon.svg';
import datagrip from '../../design/brand/ide/DataGrip_icon.svg';
import rustrover from '../../design/brand/ide/RustRover_icon.svg';
import jumping from '../../design/brand/kodee/kodee-jumping.svg';
import waving from '../../design/brand/kodee/kodee-waving.svg';
import greeting from '../../design/brand/kodee/kodee-greeting.svg';
import sitting from '../../design/brand/kodee/kodee-sitting.svg';
import naughty from '../../design/brand/kodee/kodee-naughty.svg';
import regular from '../../design/brand/kodee/kodee-regular.svg';

export const LOGO = jetbrains;
export const KOTLIN = kotlin;
export const KODEE_REGULAR = regular;

/** Tower sections from the bottom: name, icon, color (design/ekrani-stand.html). */
export const IDES: readonly { name: string; icon: string; color: string }[] = [
  { name: 'IntelliJ IDEA', icon: idea, color: '#FE2857' },
  { name: 'PyCharm', icon: pycharm, color: '#00D886' },
  { name: 'WebStorm', icon: webstorm, color: '#00C4F4' },
  { name: 'GoLand', icon: goland, color: '#D249FC' },
  { name: 'PhpStorm', icon: phpstorm, color: '#7256FF' },
  { name: 'RubyMine', icon: rubymine, color: '#FF8100' },
  { name: 'CLion', icon: clion, color: '#009AE5' },
  { name: 'Rider', icon: rider, color: '#FFB700' },
  { name: 'DataGrip', icon: datagrip, color: '#FF43F2' },
  { name: 'RustRover', icon: rustrover, color: '#FF004C' },
];

/** Official poses: file, where the feet sit (share of picture height), scale. */
export const POSES: readonly { src: string; feet: number; scale: number }[] = [
  { src: jumping, feet: 0.81, scale: 1 },
  { src: waving, feet: 0.8, scale: 1 },
  { src: greeting, feet: 0.79, scale: 1 },
  { src: sitting, feet: 0.76, scale: 1 },
  { src: naughty, feet: 0.81, scale: 1 },
  { src: regular, feet: 0.91, scale: 0.78 },
];
