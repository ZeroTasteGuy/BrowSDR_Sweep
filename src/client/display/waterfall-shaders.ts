export const waterfallVertexShader = `
attribute vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }
`;

/**
 * First pass, only for rows that changed: one texel per screen column and history slot, holding the
 * peak of the bins under that column, smoothed across frequency. dB packed into two bytes (r, g).
 */
export const waterfallColumnShader = `
precision highp float;
uniform sampler2D history;
uniform vec2 textureSize;
uniform float width;
uniform float tiles;
uniform float offset;
uniform float zoom;
uniform float bins;
uniform float levelOffset;
uniform float levelBins;
uniform float levelScale;
// Frequency smoothing: weight of each neighbouring column, 0 for none.
uniform float keepX;

float powerAt(float index, float slot) {
    float location = levelOffset + clamp(index, 0.0, levelBins - 1.0);
    vec2 uv = vec2(mod(location, textureSize.x) + 0.5, slot * tiles + floor(location / textureSize.x) + 0.5) / textureSize;
    vec4 encodedPower = texture2D(history, uv);
    return encodedPower.a * 65280.0 + encodedPower.r * 255.0;
}

float peakAt(float slot, float dx) {
    float left = (offset + (gl_FragCoord.x + dx - 0.5) / width / zoom) * bins / levelScale;
    float right = (offset + (gl_FragCoord.x + dx + 0.5) / width / zoom) * bins / levelScale;
    float first = floor(left);
    float peak = 0.0;
    for (int i = 0; i < 5; i++) {
        float index = first + float(i);
        if (index < ceil(right)) peak = max(peak, powerAt(index, slot));
    }
    return peak;
}

void main() {
    float slot = floor(gl_FragCoord.y);
    float total = peakAt(slot, 0.0);
    float weight = 1.0;
    float w = keepX;
    for (int d = 1; d <= 4; d++) {
        if (w < 0.05) break;
        total += w * (peakAt(slot, -float(d)) + peakAt(slot, float(d)));
        weight += 2.0 * w;
        w *= keepX;
    }
    float value = floor(total / weight + 0.5);
    float high = floor(value / 256.0);
    gl_FragColor = vec4(high / 255.0, (value - high * 256.0) / 255.0, 0.0, 1.0);
}
`;

/** Second pass, every frame: scroll, smooth over time and colour the prepared columns. */
export const waterfallFragmentShader = `
precision highp float;
uniform sampler2D columns;
uniform sampler2D palette;
uniform vec2 viewport;
uniform float slots;
uniform float rows;
uniform float current;
uniform float validRows;
uniform float empty;
uniform float fraction;
uniform vec2 range;
// Time smoothing: weight of each older row, 0 for none.
uniform float keep;

float levelAt(float row) {
    float slot = mod(current - row + slots, slots);
    vec4 encodedPower = texture2D(columns, vec2(gl_FragCoord.x / viewport.x, (slot + 0.5) / slots));
    return -192.0 + (encodedPower.r * 65280.0 + encodedPower.g * 255.0) * (256.0 / 65535.0);
}

// Each shown row averages itself with the older rows below it,
// so the whole history follows the setting, not just rows drawn after a change.
vec4 colourAt(float row) {
    if (row > validRows) return vec4(vec3(empty), 1.0);
    float total = levelAt(row);
    float weight = 1.0;
    float w = keep;
    for (int k = 1; k < 16; k++) {
        if (w < 0.02 || row + float(k) > validRows) break;
        total += w * levelAt(row + float(k));
        weight += w;
        w *= keep;
    }
    float normalized = clamp((total / weight - range.x) / (range.y - range.x), 0.0, 1.0);
    return texture2D(palette, vec2((normalized * 255.0 + 0.5) / 256.0, 0.5));
}

void main() {
    float row = clamp((1.0 - gl_FragCoord.y / viewport.y) * rows - fraction + 1.0, 0.0, rows);
    gl_FragColor = mix(colourAt(floor(row)), colourAt(min(floor(row) + 1.0, rows)), fract(row));
}
`;
