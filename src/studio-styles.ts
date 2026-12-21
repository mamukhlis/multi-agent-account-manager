// Katalog 50 style animasi dari Space Studio Animasi (sumber unggahan
// Andro: "Rangkuman Style Video AI" oleh @ai.withphil). Thumbnail di
// Thumbnail base64 di studio-style-thumbs.ts.

export interface StudioStyle {
  name: string;
  /** Label grup pendek: Era I, Era II, Material I, Material II, Koreksi. */
  group: string;
  note: string;
  thumb: string;
}

import { STYLE_THUMBS } from "./studio-style-thumbs";

function thumbUrl(file: string): string {
  return STYLE_THUMBS[file] ?? "";
}

export const STUDIO_STYLE_GROUPS = ["Era I", "Era II", "Material I", "Material II", "Koreksi"] as const;

export const STUDIO_STYLES: StudioStyle[] = [
  { name: "Rubber Hose 1929", group: "Era I", note: "", thumb: thumbUrl("rubber-hose-1929.webp") },
  { name: "Silhouette", group: "Era I", note: "", thumb: thumbUrl("silhouette.webp") },
  { name: "Pinscreen", group: "Era I", note: "", thumb: thumbUrl("pinscreen.webp") },
  { name: "Screwball Cartoon 1940s", group: "Era I", note: "", thumb: thumbUrl("screwball-cartoon-1940s.webp") },
  { name: "Flat Western 1950s", group: "Era I", note: "", thumb: thumbUrl("flat-western-1950s.webp") },
  { name: "Saturday Morning 1960s", group: "Era I", note: "", thumb: thumbUrl("saturday-morning-1960s.webp") },
  { name: "Xerox Animation 1961", group: "Era I", note: "", thumb: thumbUrl("xerox-animation-1961.webp") },
  { name: "Psychedelic Pop 1968", group: "Era I", note: "", thumb: thumbUrl("psychedelic-pop-1968.webp") },
  { name: "Marionettes", group: "Era I", note: "", thumb: thumbUrl("marionettes.webp") },
  { name: "Soviet Puppet 1970s", group: "Era I", note: "", thumb: thumbUrl("soviet-puppet-1970s.webp") },
  { name: "Fog Cut-Out", group: "Era I", note: "", thumb: thumbUrl("fog-cut-out.webp") },
  { name: "Ligne Claire", group: "Era I", note: "", thumb: thumbUrl("ligne-claire.webp") },
  { name: "Battle Anime 90s", group: "Era II", note: "", thumb: thumbUrl("battle-anime-90s.webp") },
  { name: "Pastoral Anime", group: "Era II", note: "", thumb: thumbUrl("pastoral-anime.webp") },
  { name: "Geometric 90s", group: "Era II", note: "", thumb: thumbUrl("geometric-90s.webp") },
  { name: "90s Gross-Out", group: "Era II", note: "", thumb: thumbUrl("90s-gross-out.webp") },
  { name: "Punk Comic", group: "Era II", note: "", thumb: thumbUrl("punk-comic.webp") },
  { name: "Folk Horror", group: "Era II", note: "", thumb: thumbUrl("folk-horror.webp") },
  { name: "Persian Fantasy", group: "Era II", note: "", thumb: thumbUrl("persian-fantasy.webp") },
  { name: "Watercolor Dream", group: "Era II", note: "", thumb: thumbUrl("watercolor-dream.webp") },
  { name: "Picture Book Gouache", group: "Era II", note: "", thumb: thumbUrl("picture-book-gouache.webp") },
  { name: "Painted Light", group: "Era II", note: "", thumb: thumbUrl("painted-light.webp") },
  { name: "Charcoal Watercolor", group: "Era II", note: "", thumb: thumbUrl("charcoal-watercolor.webp") },
  { name: "Surreal Cut-Out 1970s", group: "Era II", note: "", thumb: thumbUrl("surreal-cut-out-1970s.webp") },
  { name: "Van Gogh Oil", group: "Material I", note: "", thumb: thumbUrl("van-gogh-oil.webp") },
  { name: "Ink Wash", group: "Material I", note: "", thumb: thumbUrl("ink-wash.webp") },
  { name: "Manuscript", group: "Material I", note: "", thumb: thumbUrl("manuscript.webp") },
  { name: "Rotoscope", group: "Material I", note: "", thumb: thumbUrl("rotoscope.webp") },
  { name: "Comic Halftone", group: "Material I", note: "Varian label slide Comic 3D", thumb: thumbUrl("comic-halftone.webp") },
  { name: "Needle Felt", group: "Material I", note: "", thumb: thumbUrl("needle-felt.webp") },
  { name: "Colored Pencil", group: "Material I", note: "", thumb: thumbUrl("colored-pencil.webp") },
  { name: "Origami Stop-Motion", group: "Material I", note: "", thumb: thumbUrl("origami-stop-motion.webp") },
  { name: "Engraving Collage", group: "Material I", note: "", thumb: thumbUrl("engraving-collage.webp") },
  { name: "Art Deco Noir", group: "Material I", note: "", thumb: thumbUrl("art-deco-noir.webp") },
  { name: "Stop-Motion Puppets", group: "Material I", note: "Varian label slide Stop-Motion", thumb: thumbUrl("stop-motion-puppets.webp") },
  { name: "Toy Stop-Motion", group: "Material I", note: "", thumb: thumbUrl("toy-stop-motion.webp") },
  { name: "Painted Ceramic", group: "Material II", note: "", thumb: thumbUrl("painted-ceramic.webp") },
  { name: "Claymation", group: "Material II", note: "", thumb: thumbUrl("claymation.webp") },
  { name: "Sign Painting", group: "Material II", note: "", thumb: thumbUrl("sign-painting.webp") },
  { name: "Scratchboard", group: "Material II", note: "", thumb: thumbUrl("scratchboard.webp") },
  { name: "Tin Toy", group: "Material II", note: "", thumb: thumbUrl("tin-toy.webp") },
  { name: "Textile Collage", group: "Material II", note: "", thumb: thumbUrl("textile-collage.webp") },
  { name: "Ukiyo-e", group: "Material II", note: "", thumb: thumbUrl("ukiyo-e.webp") },
  { name: "Cel-Shaded 3D", group: "Material II", note: "", thumb: thumbUrl("cel-shaded-3d.webp") },
  { name: "Painterly 3D", group: "Material II", note: "", thumb: thumbUrl("painterly-3d.webp") },
  { name: "Comic 3D", group: "Material II", note: "", thumb: thumbUrl("comic-3d.webp") },
  { name: "Sand Animation", group: "Material II", note: "Bukan label slide, hanya disebut di caption", thumb: thumbUrl("sand-animation.webp") },
  { name: "Fabric Applique", group: "Material II", note: "Panel tambahan, bukan label slide", thumb: thumbUrl("fabric-applique.webp") },
  { name: "Oil Painting", group: "Koreksi", note: "Label slide postingan 1", thumb: thumbUrl("oil-painting.webp") },
  { name: "Stop-Motion", group: "Koreksi", note: "Label slide postingan 4", thumb: thumbUrl("stop-motion.webp") },
];
