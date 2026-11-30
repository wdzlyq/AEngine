#version 310 es

#extension GL_GOOGLE_include_directive : enable

#include "constants.h"

layout(input_attachment_index = 0, set = 0, binding = 0) uniform highp subpassInput in_color;

layout(set = 0, binding = 1) uniform sampler2D color_grading_lut_texture_sampler;

layout(location = 0) out highp vec4 out_color;

void main()
{
    // LUT layout: width = N*N, height = N  (e.g. 256x16, so N=16)
    // N tiles laid out horizontally; tile index = B channel.
    // Within each tile: X axis = R, Y axis = G.
    // The hardware Linear sampler handles bilinear interpolation for R and G.
    // We manually lerp between the two adjacent B tiles (simulating the sampler
    // along the third axis, as required by the assignment).

    highp ivec2 lut_tex_size = textureSize(color_grading_lut_texture_sampler, 0);
    highp float _COLORS      = float(lut_tex_size.y); // N = 16

    highp vec4  color = subpassLoad(in_color).rgba;

    // Clamp input to valid range
    highp float r = clamp(color.r, 0.0, 1.0);
    highp float g = clamp(color.g, 0.0, 1.0);
    highp float b = clamp(color.b, 0.0, 1.0);

    // B axis: find the two adjacent tiles and the blend fraction
    highp float b_scaled = b * (_COLORS - 1.0);
    highp float b_floor  = floor(b_scaled);
    highp float b_frac   = b_scaled - b_floor;

    // Tile width in UV space
    highp float tile_width = 1.0 / _COLORS;

    // R and G UVs: half-texel offset to hit texel centres.
    // We clamp r_uv to stay strictly inside the tile so that the Linear
    // sampler never reads across the tile boundary into the adjacent tile.
    highp float half_texel = 0.5 / (float(lut_tex_size.x)); // 0.5/256
    highp float r_uv = r * ((_COLORS - 1.0) / _COLORS) * tile_width + half_texel;
    highp float g_uv = g * ((_COLORS - 1.0) / _COLORS) + 0.5 / _COLORS;

    // Clamp r_uv to [half_texel, tile_width - half_texel] within its tile
    // so the Linear sampler won't bleed into the neighbouring tile.
    r_uv = clamp(r_uv, half_texel, tile_width - half_texel);

    // Sample the two B tiles and manually lerp (simulating the 3rd axis)
    highp vec2 uv0 = vec2(b_floor       * tile_width + r_uv, g_uv);
    highp vec2 uv1 = vec2((b_floor + 1.0) * tile_width + r_uv, g_uv);

    out_color = mix(texture(color_grading_lut_texture_sampler, uv0),
                   texture(color_grading_lut_texture_sampler, uv1),
                   b_frac);
}

