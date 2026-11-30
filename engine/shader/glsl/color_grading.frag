#version 310 es

#extension GL_GOOGLE_include_directive : enable

#include "constants.h"

layout(input_attachment_index = 0, set = 0, binding = 0) uniform highp subpassInput in_color;

layout(set = 0, binding = 1) uniform sampler2D color_grading_lut_texture_sampler;

layout(location = 0) out highp vec4 out_color;

// 4x4 Bayer ordered-dither matrix, values in [0,15]
// Each entry gives the threshold for one screen-space position.
highp float bayer4x4(highp ivec2 p)
{
    const int bayer[16] = int[16](
         0,  8,  2, 10,
        12,  4, 14,  6,
         3, 11,  1,  9,
        15,  7, 13,  5
    );
    return float(bayer[(p.y & 3) * 4 + (p.x & 3)]) / 16.0; // [0, 1)
}

void main()
{
    highp ivec2 lut_tex_size = textureSize(color_grading_lut_texture_sampler, 0);
    highp float _COLORS      = float(lut_tex_size.y); // 16

    highp vec4 color = subpassLoad(in_color).rgba;

    // Dithering: add ±0.5 LUT-cell noise before quantization so
    // pixels near a cell boundary are randomly rounded up or down.
    // The noise is a Bayer pattern (spatially ordered, zero net shift)
    // so it averages out over 4x4 blocks with no colour drift.
    highp float cell   = 1.0 / (_COLORS - 1.0);           // one LUT cell width
    highp float dither = (bayer4x4(ivec2(gl_FragCoord.xy)) - 0.5) * cell;
    highp vec3  c      = clamp(color.rgb + dither, 0.0, 1.0);

    // Standard 3D LUT lookup on the dithered colour.
    // LUT layout: N tiles wide, each tile N×N; B selects the tile,
    // R indexes within a tile horizontally, G indexes vertically.
    highp float b_scaled = c.b * (_COLORS - 1.0);
    highp float b_floor  = floor(b_scaled);
    highp float b_frac   = b_scaled - b_floor;

    highp float tile_width = 1.0 / _COLORS;
    highp float r_uv = (c.r * (_COLORS - 1.0) + 0.5) / (_COLORS * _COLORS);
    highp float g_uv = (c.g * (_COLORS - 1.0) + 0.5) / _COLORS;

    highp vec2 uv0 = vec2(b_floor       * tile_width + r_uv, g_uv);
    highp vec2 uv1 = vec2((b_floor + 1.0) * tile_width + r_uv, g_uv);

    highp vec4 lut_color = mix(texture(color_grading_lut_texture_sampler, uv0),
                               texture(color_grading_lut_texture_sampler, uv1),
                               b_frac);

    out_color = lut_color;
}
