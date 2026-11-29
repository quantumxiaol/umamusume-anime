// Prepare face references and register AI-edited expressions onto native sprites.
import {spawnSync} from 'node:child_process';
import {
  existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync,
  rmSync, writeFileSync,
} from 'node:fs';
import {basename, dirname, join, parse, relative, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const usage = [
  'node scripts/expression_pack.mjs init --source PNG --crop X,Y,SIZE --recipe FILE [--speaker-id ID] [--output DIR]',
  'node scripts/expression_pack.mjs prepare --recipe FILE --work-dir DIR',
  'node scripts/expression_pack.mjs build   --recipe FILE --work-dir DIR [--output DIR] [--only NAME]...',
].join('\n');

function run(tool, args, input, maxBuffer = 1024 * 1024) {
  const result = spawnSync(tool, args, {input, maxBuffer});
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.toString().trim() || tool + ' failed');
  return result.stdout;
}

function dimensions(file) {
  const result = run('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height', '-of', 'json', file]);
  const stream = JSON.parse(result).streams[0];
  if (!stream?.width || !stream.height) throw new Error('No image in ' + file);
  return stream;
}

function rawFrame(args, format, width, height) {
  const length = width * height * (format === 'rgba' ? 4 : 3);
  const bytes = run('ffmpeg', ['-v', 'error', '-nostdin', ...args, '-frames:v', '1',
    '-f', 'rawvideo', '-pix_fmt', format, 'pipe:1'], undefined, length + 65536);
  if (bytes.length !== length) throw new Error('Unexpected frame dimensions');
  return bytes;
}

function writePng(file, pixels, format, width, height, filters = []) {
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', format,
    '-s', width + 'x' + height, '-i', 'pipe:0', ...filters, '-frames:v', '1', '-update', '1', file], pixels);
}

function validateCrop({x, y, size}, referenceSize, {width, height}) {
  if (![x, y, size, referenceSize].every(Number.isSafeInteger) ||
      x < 0 || y < 0 || size < 1 || referenceSize < 1 ||
      x + size > width || y + size > height) throw new Error('Face crop falls outside the source or has an invalid size');
}

function assetPath(file) {
  const absolute = resolve(file);
  const local = relative(root, absolute);
  return local.split(sep)[0] === '..' ? absolute : local;
}

function initRecipe({source, crop, recipe, speaker, output}) {
  const bounds = dimensions(source);
  validateCrop(crop, 1024, bounds);
  const speakerId = speaker ?? basename(dirname(resolve(source)));
  if (!speakerId || speakerId === '.' || speakerId === '..' || basename(speakerId) !== speakerId) {
    throw new Error('Expected a character directory name for --speaker-id');
  }
  const target = output ?? join(root, 'characters_live2d', speakerId, parse(source).name);
  const pose = {
    speakerId, source: assetPath(source), output: assetPath(target), crop, regions: [],
    expressions: {
      pout: 'She tries to hide her disappointment. Draw a small pout and lower her gaze.',
      glance: 'She glances sideways toward her partner, with a restrained mouth and a clear shift in gaze.',
      smile: 'Her guarded expression gives way to a warm smile. Soften her eyes and lift the corners of her mouth.',
    },
  };
  mkdirSync(dirname(resolve(recipe)), {recursive: true});
  writeFileSync(recipe, JSON.stringify(pose, null, 2) + '\n', {flag: 'wx'});
  console.log(recipe);
}

function loadPose(file) {
  const pose = JSON.parse(readFileSync(file, 'utf8'));
  pose.source = resolve(root, pose.source);
  const {width, height} = dimensions(pose.source);
  pose.referenceSize ??= 1024;
  pose.feather ??= pose.referenceSize / 80;
  validateCrop(pose.crop, pose.referenceSize, {width, height});
  if (!Number.isFinite(pose.feather) || pose.feather < 0) throw new Error('Invalid feather width');
  const entries = Object.entries(pose.expressions ?? {});
  if (!entries.length || entries.some(([id, direction]) =>
    !/^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u.test(id) || typeof direction !== 'string' || !direction.trim())) {
    throw new Error('Each expression needs a filename-safe name and a direction');
  }
  for (const region of pose.regions ?? []) {
    if (!Array.isArray(region) || region.length < 3 || region.some(point =>
      !Array.isArray(point) || point.length !== 2 || point.some(v => !Number.isFinite(v) || v < 0 || v > pose.referenceSize))) {
      throw new Error('Each region needs at least three points in the reference square');
    }
  }
  return {...pose, width, height};
}

function referencePixels({source, crop: {x, y, size}, referenceSize}) {
  // The lavfi YUV background needs even dimensions. Crop again in RGB for odd face sizes.
  const even = size + size % 2;
  const filter = '[1:v]crop=' + [size, size, x, y].join(':') + ':exact=1[face];' +
    '[0:v][face]overlay=0:0:format=rgb,crop=' + size + ':' + size + ':0:0,' +
    'scale=' + referenceSize + ':' + referenceSize + ':flags=lanczos,format=rgb24';
  return rawFrame(['-f', 'lavfi', '-i', 'color=c=0xf2f1ef:s=' + even + 'x' + even,
    '-i', source, '-filter_complex', filter], 'rgb24', referenceSize, referenceSize);
}

function checkReference(file, pixels, size) {
  const {width, height} = dimensions(file);
  if (width !== size || height !== size || !rawFrame(['-i', file], 'rgb24', size, size).equals(pixels)) {
    throw new Error('The prepared face differs from this pose. Prepare its edits in a separate work directory.');
  }
}

// Distance to the nearest polygon edge gives an inward feather in reference pixels.
function regionWeight(x, y, polygon, feather) {
  let inside = false;
  let nearest = Infinity;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ax, ay] = polygon[j];
    const [bx, by] = polygon[i];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
    const dx = bx - ax, dy = by - ay;
    const lengthSq = dx * dx + dy * dy;
    if (lengthSq === 0) continue;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / lengthSq));
    nearest = Math.min(nearest, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  if (!inside) return 0;
  if (feather === 0) return 1;
  const t = Math.min(1, nearest / feather);
  return t * t * (3 - 2 * t);
}

function faceWeights({crop: {size}, referenceSize, regions, feather}) {
  if (!regions?.length) throw new Error('Mark the eye and mouth regions on reference.png first');
  const scale = referenceSize / size;
  return Float64Array.from({length: size * size}, (_, i) => {
    const x = ((i % size) + .5) * scale, y = (Math.floor(i / size) + .5) * scale;
    return Math.max(...regions.map(region => regionWeight(x, y, region, feather)));
  });
}

function prepare(pose, work, reference) {
  mkdirSync(join(work, 'prompts'), {recursive: true});
  mkdirSync(join(work, 'edits'), {recursive: true});
  const size = pose.referenceSize;
  const file = join(work, 'reference.png');
  if (existsSync(file)) checkReference(file, reference, size);
  else writePng(file, reference, 'rgb24', size, size);
  const anchors = pose.anchors ?? 'hair, clothing, background and lighting';
  const instruction = 'Edit the supplied square face crop as a registered visual novel expression cel. ' +
    'The reference is the exact canvas, not a pose suggestion. Trace its crop, head tilt, scale, chin, nose, ' +
    anchors + ' in exactly the same positions, including cut-off shapes at the borders. ' +
    'Change only the eyelids, brows, direction of the eyes and mouth inside the face. ' +
    'Keep the original iris colours, cel shading, line weight and flat skin palette. ' +
    'Use the full square for one face, edge to edge, with no margins, labels or panels.';
  for (const [id, direction] of Object.entries(pose.expressions)) {
    writeFileSync(join(work, 'prompts', id + '.txt'), instruction + '\n\nExpression: ' + direction + '\n');
  }
  if (pose.regions?.length) {
    const mask = Buffer.from(faceWeights(pose).map(weight => Math.round(255 * weight)));
    writePng(join(work, 'mask.png'), mask, 'gray', pose.crop.size, pose.crop.size,
      ['-vf', 'scale=' + size + ':' + size + ':flags=neighbor']);
  }
  console.log(file);
}

function register(pose, native, weights, edit, file) {
  const {width, height} = dimensions(edit);
  if (width !== height) throw new Error('Expected a square face edit in ' + edit);
  const {x, y, size} = pose.crop;
  const face = rawFrame(['-i', edit, '-vf', 'scale=' + size + ':' + size + ':flags=lanczos'], 'rgba', size, size);
  const result = Buffer.from(native);
  let changed = 0;
  weights.forEach((weight, i) => {
    const dest = ((y + Math.floor(i / size)) * pose.width + x + i % size) * 4;
    const mix = weight * face[4 * i + 3] / 255;
    if (!mix || !native[dest + 3]) return;
    let different = false;
    for (let c = 0; c < 3; c++) {
      result[dest + c] = Math.round(native[dest + c] * (1 - mix) + face[4 * i + c] * mix);
      if (result[dest + c] !== native[dest + c]) different = true;
    }
    if (different) changed++;
  });
  if (!changed) throw new Error('No visible facial pixels changed for ' + edit);
  writePng(file, result, 'rgba', pose.width, pose.height);
  return changed;
}

function checkExisting(source, target) {
  if (!readFileSync(source).equals(readFileSync(target))) {
    throw new Error('Existing artwork differs at ' + target + '. Choose a new output directory for this version.');
  }
}

function build(pose, work, output, reference, only) {
  const ids = [...new Set(only ?? Object.keys(pose.expressions))];
  for (const id of ids) {
    if (!Object.hasOwn(pose.expressions, id)) throw new Error('Unknown expression in this recipe: ' + id);
  }
  checkReference(join(work, 'reference.png'), reference, pose.referenceSize);
  const weights = faceWeights(pose);
  const native = rawFrame(['-i', pose.source], 'rgba', pose.width, pose.height);
  mkdirSync(dirname(output), {recursive: true});
  const stage = mkdtempSync(join(dirname(output), '.expression-pack-'));
  try {
    const changedPixels = {};
    for (const id of ids) {
      const file = id + '.png';
      changedPixels[id] = register(pose, native, weights, join(work, 'edits', file), join(stage, file));
      if (existsSync(join(output, file))) checkExisting(join(stage, file), join(output, file));
    }
    if (!existsSync(output)) {
      try {
        renameSync(stage, output);
        return changedPixels;
      } catch (err) {
        if (err.code !== 'ENOTEMPTY' && err.code !== 'EEXIST') throw err;
      }
    }
    // Extend an existing pack only after every requested edit has passed registration.
    for (const id of ids) {
      const file = id + '.png', target = join(output, file);
      try { linkSync(join(stage, file), target); }
      catch (err) {
        if (err.code !== 'EEXIST') throw err;
        checkExisting(join(stage, file), target);
      }
    }
    return changedPixels;
  } finally {
    rmSync(stage, {recursive: true, force: true});
  }
}

export function parsePackArgs(argv) {
  const {values, positionals} = parseArgs({args: argv, allowPositionals: true, options: {
    recipe: {type: 'string'}, 'work-dir': {type: 'string'}, output: {type: 'string'}, help: {type: 'boolean'},
    source: {type: 'string'}, crop: {type: 'string'}, 'speaker-id': {type: 'string'},
    only: {type: 'string', multiple: true},
  }});
  if (values.help) return {help: true};
  const [mode] = positionals;
  if (positionals.length !== 1 || !values.recipe || (values.only && mode !== 'build')) throw new Error(usage);
  if (mode === 'init') {
    if (!values.source || !/^\d+,\d+,\d+$/.test(values.crop ?? '')) throw new Error(usage);
    const [x, y, size] = values.crop.split(',').map(Number);
    return {mode, recipe: values.recipe, source: values.source, crop: {x, y, size},
      speaker: values['speaker-id'], output: values.output};
  }
  if (!['prepare', 'build'].includes(mode) || !values['work-dir']) throw new Error(usage);
  return {mode, recipe: values.recipe, work: resolve(values['work-dir']), output: values.output, only: values.only};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parsePackArgs(process.argv.slice(2));
    if (args.help) console.log(usage);
    else if (args.mode === 'init') initRecipe(args);
    else {
      const pose = loadPose(args.recipe);
      const reference = referencePixels(pose);
      if (args.mode === 'prepare') prepare(pose, args.work, reference);
      else {
        if (!args.output && !pose.output) throw new Error('Set output in the recipe or pass --output DIR');
        const output = args.output ? resolve(args.output) : resolve(root, pose.output);
        console.log(JSON.stringify(build(pose, args.work, output, reference, args.only), null, 2));
      }
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
