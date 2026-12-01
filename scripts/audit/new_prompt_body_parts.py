from pathlib import Path
import re
TOP = """Head
Arm | arms
Leg | legs
Hand | hands
Foot | feet
Eye | eyes
Nose
Mouth
Ear | ears
Finger | fingers
Toe | toes
Heart
Brain
Hair
Knee | knees
Elbow
Shoulder
Neck
Back
Chest
Stomach | tummy, belly
Lungs | lung
Liver
Kidney | kidneys
Teeth | tooth
Tongue
Lips | lip
Skin
Face
Chin
Cheek | cheeks
Forehead
Eyebrow | eyebrows
Eyelash | eyelashes
Eyelid | eyelids
Thumb
Wrist
Ankle
Hip | hips
Waist
Thigh
Calf | calves
Shin
Heel
Palm
Fingernail | nail, nails, fingernails
Toenail | toenails
Knuckle | knuckles
Belly button | navel, bellybutton
Butt | buttocks, bottom, bum
Throat
Intestines | intestine, bowels, bowel, gut, guts
Small intestine
Large intestine | colon
Bladder
Pancreas
Spleen
Gallbladder | gall bladder
Appendix
Esophagus | oesophagus, food pipe
Trachea | windpipe
Larynx | voice box
Tonsils | tonsil
Thyroid
Uterus | womb
Ovaries | ovary
Prostate
Veins | vein
Arteries | artery
Blood
Nerves | nerve
Muscles | muscle
Spinal cord
Diaphragm
Biceps | bicep
Triceps | tricep
Abs | abdominals, six pack
Quadriceps | quads, quad
Hamstring | hamstrings
Pectorals | pecs, pec
Gluteus maximus | glutes, glute
Deltoid | delts, deltoids
Trapezius | traps
Latissimus dorsi | lats
Achilles tendon | achilles
Cartilage
Tendons | tendon
Ligaments | ligament
ACL | anterior cruciate ligament
Bone marrow | marrow
Retina
Pupil
Iris
Cornea
Lens
Eardrum | ear drum
Cochlea
Nostril | nostrils
Gums | gum
Palate | roof of the mouth
Uvula
Earlobe | ear lobe, earlobes
Temple
Scalp
Armpit | underarm, armpits
Forearm
Groin
Torso | trunk
Abdomen
Adam's apple | adams apple
Nipple | nipples
Breast | breasts
Pinky | little finger, pinkie
Index finger | pointer finger
Ring finger
Middle finger
Big toe
Sole
Arch
Fingertip | fingertips
Cuticle
Pharynx
Adenoids
Epiglottis
Sinuses | sinus
Alveoli
Bronchi | bronchus, bronchial tubes
Aorta
Vena cava
Pituitary gland | pituitary
Adrenal glands | adrenal gland, adrenals
Hypothalamus
Cerebellum
Cerebrum
Brainstem | brain stem
Hippocampus
Amygdala
Thymus
Lymph nodes | lymph node
Sweat glands | sweat gland
Duodenum
Rectum
Anus
Ureter | ureters
Urethra
Obliques
Rotator cuff
Hip flexor | hip flexors
Instep
"""
bones = Path("data/answers/bones.txt").read_text(encoding="utf8").splitlines()[1:]
items = [l.strip() for l in TOP.strip().splitlines()]
for b in bones:
    name = b.split("=")[0].strip()
    items.append(name)
seen=set(); out=[]
for it in items:
    k=re.sub(r"[^a-z]","",it.split("|")[0].lower())
    if k in seen: print("dup",it); continue
    seen.add(k); out.append(it)
N=len(out)
lines=["# body-parts: Name | alias = rating (1 common .. 100 rare). Outside parts and organs first, then the old bones list."]
for i,it in enumerate(out):
    lines.append(f"{it} = {round(1+97*i/(N-1),2):g}")
Path("data/answers/body-parts.txt").write_text("\n".join(lines)+"\n",encoding="utf8")
print(N)
