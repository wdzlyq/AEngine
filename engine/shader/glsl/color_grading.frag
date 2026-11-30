#version 310 es

#extension GL_GOOGLE_include_directive : enable

#include "constants.h"

layout(input_attachment_index = 0, set = 0, binding = 0) uniform highp subpassInput in_color;

layout(set = 0, binding = 1) uniform sampler2D color_grading_lut_texture_sampler;

layout(location = 0) out highp vec4 out_color;

void main()
{
    // LUT layout: width = N*N, height = N  (256x16 -> N=16)
    // N tiles laid out horizontally. Within each tile: X=R, Y=G. Tile index = B.
    // The hardware Linear sampler handles bilinear interpolation for R and G.
    // We manually lerp between the two adjacent B-axis tiles (simulating the
    // sampler along the third axis, as described in the assignment spec).

    highp ivec2 lut_tex_size = textureSize(color_grading_lut_texture_sampler, 0);
    highp float _COLORS      = float(lut_tex_size.y); // N = 16

    highp vec4 color = subpassLoad(in_color).rgba;

    // B axis: select the two adjacent tiles and compute the blend weight
    highp float b_scaled = color.b * (_COLORS - 1.0);
    highp float b_floor  = floor(b_scaled);
    highp float b_frac   = b_scaled - b_floor;

    highp float tile_width = 1.0 / _COLORS;

    // R and G UVs: half-texel offset places the sample at texel centres.
    highp float r_uv = (color.r * (_COLORS - 1.0) + 0.5) / (_COLORS * _COLORS);
    highp float g_uv = (color.g * (_COLORS - 1.0) + 0.5) / _COLORS;

    // Sample the two B tiles and lerp between them
    highp vec2 uv0 = vec2(b_floor       * tile_width + r_uv, g_uv);
    highp vec2 uv1 = vec2((b_floor + 1.0) * tile_width + r_uv, g_uv);

    out_color = mix(texture(color_grading_lut_texture_sampler, uv0),
                   texture(color_grading_lut_texture_sampler, uv1),
                   b_frac);
}
