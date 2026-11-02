"""
GUI Asset Generator — High-DPI Procedural Studio Renderer
=========================================================
Generates ultra-crisp dark-studio visual assets matching the Linear/Raycast design system:
  - assets/images/app_logo.png (512x512)
  - assets/images/app_icon.ico (multi-res 256, 128, 64, 48, 32, 16)
  - assets/images/hero_banner.png (1200x240)
  - assets/images/empty_state_log.png (400x400)

Renders at 4x supersampling with Lanczos downsampling for sub-pixel anti-aliasing.
Strictly zero emojis and pure geometric tech aesthetics.
"""

from __future__ import annotations

import math
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

OUTPUT_DIR = Path(__file__).resolve().parent.parent / "assets" / "images"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

# Color Palette (Linear / Raycast Dark Studio)
C_OBSIDIAN = (11, 15, 23)        # #0B0F17
C_SURFACE = (17, 24, 39)         # #111827
C_ELEVATED = (31, 41, 55)        # #1F2937
C_BORDER = (38, 48, 66)          # #263042
C_COBALT = (59, 130, 246)        # #3B82F6
C_COBALT_GLOW = (59, 130, 246, 70)
C_EMERALD = (16, 185, 129)       # #10B981
C_MUTED = (156, 163, 175)        # #9CA3AF
C_WHITE = (249, 250, 251)        # #F9FAFB


def render_logo(final_size: int = 512) -> Image.Image:
    """Render a sleek geometric acoustic waveform emblem inside a dark obsidian hexagon."""
    scale = 4
    w = final_size * scale
    h = final_size * scale
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    cx, cy = w // 2, h // 2
    r_outer = int(w * 0.44)
    r_inner = int(w * 0.40)

    # 1. Dark obsidian hexagonal base with subtle border
    def get_hexagon_points(center_x, center_y, radius):
        points = []
        for i in range(6):
            angle_deg = 60 * i - 30
            angle_rad = math.radians(angle_deg)
            px = center_x + radius * math.cos(angle_rad)
            py = center_y + radius * math.sin(angle_rad)
            points.append((px, py))
        return points

    outer_hex = get_hexagon_points(cx, cy, r_outer)
    inner_hex = get_hexagon_points(cx, cy, r_inner)

    # Background hexagon
    draw.polygon(outer_hex, fill=(*C_SURFACE, 255), outline=(*C_BORDER, 255), width=8 * scale)
    draw.polygon(inner_hex, fill=(*C_OBSIDIAN, 255))

    # Inner decorative hair-line hexagon
    subtle_hex = get_hexagon_points(cx, cy, int(r_inner * 0.88))
    draw.polygon(subtle_hex, outline=(*C_BORDER, 140), width=3 * scale)

    # 2. Geometric Acoustic Waveform Bars (Vertical high-contrast bars)
    bar_count = 11
    bar_width = int(12 * scale)
    bar_spacing = int(24 * scale)
    total_width = bar_count * bar_width + (bar_count - 1) * bar_spacing
    start_x = cx - total_width // 2

    height_factors = [0.22, 0.45, 0.70, 0.95, 0.65, 1.0, 0.75, 0.90, 0.55, 0.35, 0.18]

    for i in range(bar_count):
        bx = start_x + i * (bar_width + bar_spacing)
        hf = height_factors[i]
        bar_h = int(hf * r_inner * 1.05)
        by1 = cy - bar_h // 2
        by2 = cy + bar_h // 2

        # Color gradient transition: Cobalt (#3B82F6) to Emerald (#10B981)
        t = i / (bar_count - 1)
        r = int(C_COBALT[0] * (1 - t) + C_EMERALD[0] * t)
        g = int(C_COBALT[1] * (1 - t) + C_EMERALD[1] * t)
        b = int(C_COBALT[2] * (1 - t) + C_EMERALD[2] * t)

        radius = bar_width // 2
        draw.rounded_rectangle([bx, by1, bx + bar_width, by2], radius=radius, fill=(r, g, b, 255))

    # Center precision indicator dot
    draw.ellipse([cx - 8 * scale, cy - 8 * scale, cx + 8 * scale, cy + 8 * scale], fill=(*C_WHITE, 240))

    # Downsample with Lanczos for sub-pixel anti-aliasing
    final_img = img.resize((final_size, final_size), Image.Resampling.LANCZOS)
    return final_img


def render_hero_banner(width: int = 1200, height: int = 240) -> Image.Image:
    """Render a studio-grade technological soundwave hero banner."""
    scale = 2
    w = width * scale
    h = height * scale
    img = Image.new("RGBA", (w, h), (*C_OBSIDIAN, 255))
    draw = ImageDraw.Draw(img)

    # 1. Subtle horizontal and vertical tech grid
    grid_spacing = 30 * scale
    for x in range(0, w, grid_spacing):
        draw.line([(x, 0), (x, h)], fill=(*C_BORDER, 50), width=1 * scale)
    for y in range(0, h, grid_spacing):
        draw.line([(0, y), (w, y)], fill=(*C_BORDER, 50), width=1 * scale)

    # 2. Glowing soundwave curves across the banner
    num_points = 240
    step = w / (num_points - 1)

    for wave_idx, (color, amp, freq, phase, line_w) in enumerate([
        ((*C_BORDER, 100), 25 * scale, 0.008, 0.5, 2 * scale),
        ((*C_COBALT, 160), 45 * scale, 0.015, 1.2, 3 * scale),
        ((*C_EMERALD, 180), 35 * scale, 0.012, 2.5, 3 * scale),
        ((*C_COBALT, 255), 65 * scale, 0.020, 0.0, 4 * scale),
    ]):
        points = []
        center_y = h * 0.52
        for i in range(num_points):
            px = i * step
            # Envelope window so wave tapers nicely at ends
            env = math.sin(math.pi * (i / (num_points - 1)))
            py = center_y + amp * math.sin(px * freq + phase) * env
            points.append((px, py))

        for j in range(len(points) - 1):
            draw.line([points[j], points[j + 1]], fill=color, width=line_w)

    # 3. Precision audio bars on right side
    bars_x_start = int(w * 0.75)
    for k in range(25):
        bx = bars_x_start + k * (14 * scale)
        bh = max(10 * scale, int((30 + abs(40 * math.sin(k * 0.45) * math.cos(k * 0.2))) * scale))
        by = int(h * 0.52 - bh // 2)
        bar_col = (*C_COBALT, 130) if k % 2 == 0 else (*C_EMERALD, 150)
        draw.rounded_rectangle([bx, by, bx + 5 * scale, by + bh], radius=2 * scale, fill=bar_col)

    # Left studio subtle vignette
    vignette = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    vdraw = ImageDraw.Draw(vignette)
    for x in range(int(w * 0.25)):
        alpha = int(180 * (1.0 - x / (w * 0.25)))
        vdraw.line([(x, 0), (x, h)], fill=(*C_OBSIDIAN, alpha))
    img = Image.alpha_composite(img, vignette)

    return img.resize((width, height), Image.Resampling.LANCZOS)


def render_empty_state(size: int = 400) -> Image.Image:
    """Render a minimalist technical dark condenser microphone & acoustic signal vector illustration."""
    scale = 4
    w = size * scale
    h = size * scale
    img = Image.new("RGBA", (w, h), (*C_SURFACE, 255))
    draw = ImageDraw.Draw(img)

    cx, cy = w // 2, int(h * 0.44)

    # Background subtle concentric radar circles
    for r in [int(w * 0.22), int(w * 0.32), int(w * 0.40)]:
        draw.ellipse([cx - r, cy - r, cx + r, cy + r], outline=(*C_BORDER, 90), width=2 * scale)

    # Condenser Microphone Body
    mic_w = int(44 * scale)
    mic_h = int(90 * scale)
    mic_rect = [cx - mic_w, cy - mic_h, cx + mic_w, cy + mic_h]

    # Metallic capsule capsule grill (upper half)
    grill_h = int(mic_h * 0.6)
    draw.rounded_rectangle([cx - mic_w, cy - mic_h, cx + mic_w, cy - mic_h + grill_h], radius=int(mic_w * 0.9), fill=(*C_ELEVATED, 255), outline=(*C_BORDER, 255), width=3 * scale)

    # Grill mesh lines
    for gy in range(cy - mic_h + 10 * scale, cy - mic_h + grill_h - 5 * scale, 6 * scale):
        draw.line([(cx - mic_w + 6 * scale, gy), (cx + mic_w - 6 * scale, gy)], fill=(*C_MUTED, 100), width=2 * scale)

    # Lower mic chassis
    draw.rectangle([cx - mic_w, cy - mic_h + grill_h, cx + mic_w, cy + mic_h], fill=(*C_OBSIDIAN, 255), outline=(*C_BORDER, 255), width=3 * scale)

    # Stand connector & base
    stem_w = int(8 * scale)
    draw.rectangle([cx - stem_w, cy + mic_h, cx + stem_w, cy + mic_h + 35 * scale], fill=(*C_BORDER, 255))
    base_w = int(60 * scale)
    draw.rounded_rectangle([cx - base_w, cy + mic_h + 35 * scale, cx + base_w, cy + mic_h + 45 * scale], radius=4 * scale, fill=(*C_ELEVATED, 255), outline=(*C_BORDER, 255), width=3 * scale)

    # Subtle acoustic wave arcs around the microphone
    for arc_r in [int(w * 0.18), int(w * 0.24)]:
        bbox = [cx - arc_r, cy - int(mic_h * 0.7) - arc_r, cx + arc_r, cy - int(mic_h * 0.7) + arc_r]
        draw.arc(bbox, start=140, end=220, fill=(*C_COBALT, 200), width=3 * scale)
        draw.arc(bbox, start=-40, end=40, fill=(*C_COBALT, 200), width=3 * scale)

    return img.resize((size, size), Image.Resampling.LANCZOS)


def main():
    print("Generating Studio Visual Assets (Anti-aliased 4x supersampling)...")

    # 1. Logo (512x512 PNG)
    logo_img = render_logo(512)
    logo_path = OUTPUT_DIR / "app_logo.png"
    logo_img.save(logo_path, format="PNG", optimize=True)
    print(f"Saved: {logo_path} ({logo_img.size})")

    # 2. Windows App Icon (.ico multi-resolution)
    ico_path = OUTPUT_DIR / "app_icon.ico"
    ico_sizes = [(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)]
    logo_img.save(ico_path, format="ICO", sizes=ico_sizes)
    print(f"Saved: {ico_path} (sizes: {ico_sizes})")

    # 3. Hero Banner (1200x240 PNG)
    hero_img = render_hero_banner(1200, 240)
    hero_path = OUTPUT_DIR / "hero_banner.png"
    hero_img.save(hero_path, format="PNG", optimize=True)
    print(f"Saved: {hero_path} ({hero_img.size})")

    # 4. Empty State Illustration (400x400 PNG)
    empty_img = render_empty_state(400)
    empty_path = OUTPUT_DIR / "empty_state_log.png"
    empty_img.save(empty_path, format="PNG", optimize=True)
    print(f"Saved: {empty_path} ({empty_img.size})")

    print("All GUI brand assets generated successfully.")


if __name__ == "__main__":
    main()
