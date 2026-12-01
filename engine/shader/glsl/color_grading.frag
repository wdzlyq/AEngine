#version 310 es

#extension GL_GOOGLE_include_directive : enable

#include "constants.h"

layout(input_attachment_index = 0, set = 0, binding = 0) uniform highp subpassInput in_color;

layout(set = 0, binding = 1) uniform sampler2D color_grading_lut_texture_sampler;

layout(location = 0) out highp vec4 out_color;

void main()
{
    highp ivec2 lut_tex_size = textureSize(color_grading_lut_texture_sampler, 0);
    highp float _COLORS      = float(lut_tex_size.y); // N = 16

    highp vec4 color = subpassLoad(in_color).rgba;

    // Clamp to [0,1]: tone-mapped highlights can slightly exceed 1.0 and
    // push r_uv / g_uv past the tile boundary into the adjacent tile.
    color.rgb = clamp(color.rgb, 0.0, 1.0);

    // B axis: manually lerp between the two adjacent tiles (simulate the
    // sampler along the third axis, as required by the assignment).
    highp float b_scaled = color.b * (_COLORS - 1.0);
    highp float b_floor  = floor(b_scaled);
    highp float b_frac   = b_scaled - b_floor;

    highp float tile_width = 1.0 / _COLORS;

    // R and G UVs with half-texel offset so the Linear sampler hits texel
    // centres and does not bleed across tile boundaries at r/g == 1.0.
    highp float r_uv = (color.r * (_COLORS - 1.0) + 0.5) / (_COLORS * _COLORS);
    highp float g_uv = (color.g * (_COLORS - 1.0) + 0.5) / _COLORS;

    highp vec2 uv0 = vec2(b_floor       * tile_width + r_uv, g_uv);
    highp vec2 uv1 = vec2((b_floor + 1.0) * tile_width + r_uv, g_uv);

    // Force mipmap level 0: adjacent pixels can have a UV delta of 1/N at tile
    // boundaries, which makes the driver pick a high mipmap level and return a
    // blurry average colour — the visible blue-purple seam lines. textureLod
    // bypasses the automatic mip selection entirely.
    out_color = mix(textureLod(color_grading_lut_texture_sampler, uv0, 0.0),
                   textureLod(color_grading_lut_texture_sampler, uv1, 0.0),
                   b_frac);
}
