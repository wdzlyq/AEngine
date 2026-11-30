#version 310 es

#extension GL_GOOGLE_include_directive : enable

#include "constants.h"

layout(input_attachment_index = 0, set = 0, binding = 0) uniform highp subpassInput in_color;

layout(set = 0, binding = 1) uniform sampler2D color_grading_lut_texture_sampler;

layout(location = 0) out highp vec4 out_color;

void main()
{
    // LUT layout: width = N*N, height = N  (256x16 -> N=16)
    // N tiles horizontally; tile index = B, within tile X=R, Y=G.
    // The hardware Linear sampler handles bilinear interpolation for R and G.
    // We manually lerp between the two adjacent B tiles (3rd axis simulation).

    highp ivec2 lut_tex_size = textureSize(color_grading_lut_texture_sampler, 0);
    highp float _COLORS      = float(lut_tex_size.y); // N = 16

    highp vec4  color = subpassLoad(in_color).rgba;

    highp float r = clamp(color.r, 0.0, 1.0);
    highp float g = clamp(color.g, 0.0, 1.0);
    highp float b = clamp(color.b, 0.0, 1.0);

    // B axis: two adjacent tiles + blend fraction
    highp float b_scaled = b * (_COLORS - 1.0);
    highp float b_floor  = floor(b_scaled);
    highp float b_frac   = b_scaled - b_floor;

    highp float tile_width = 1.0 / _COLORS;
    highp float half_texel = 0.5 / float(lut_tex_size.x); // 0.5/256

    // UV within each tile.
    // Clamp so the Linear sampler's two reads both stay inside [0, N-1].
    // Bilinear reads floor(p) and floor(p)+1 where p = uv*W - 0.5.
    // Need floor(p)+1 <= N-1  =>  p <= N-2  =>  uv <= (N-1.5)/W
    highp float r_uv_max = (_COLORS - 1.5) / float(lut_tex_size.x); // 14.5/256
    highp float g_uv_max = (_COLORS - 1.5) / _COLORS;               // 14.5/16

    highp float r_uv = clamp(r * (_COLORS - 1.0) / float(lut_tex_size.x) + half_texel,
                              half_texel, r_uv_max);
    highp float g_uv = clamp(g * (_COLORS - 1.0) / _COLORS           + 0.5 / _COLORS,
                              0.5 / _COLORS, g_uv_max);

    // Sample tile b_floor and b_floor+1, lerp on B axis
    highp vec2 uv0 = vec2(b_floor       * tile_width + r_uv, g_uv);
    highp vec2 uv1 = vec2((b_floor + 1.0) * tile_width + r_uv, g_uv);

    out_color = mix(texture(color_grading_lut_texture_sampler, uv0),
                   texture(color_grading_lut_texture_sampler, uv1),
                   b_frac);
}
