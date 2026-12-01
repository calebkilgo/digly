import re
from pathlib import Path

OFFICE = """Computer | pc, desktop, desktop computer, computer tower
Desk
Chair | office chair, desk chair, swivel chair
Stapler
Pen | pens, ballpoint pen
Pencil | pencils
Paper | printer paper, copy paper, ream of paper
Printer
Phone | telephone, desk phone, office phone
Keyboard
Mouse | computer mouse
Monitor | computer monitor, screen, computer screen
Paper clip | paperclip, paper clips
Laptop
Scissors
Sticky notes | post it, post it notes, sticky note, post its
Tape | scotch tape, sellotape
Calculator
Filing cabinet | file cabinet
Copier | photocopier, copy machine, xerox, xerox machine
Folder | file folder, manila folder
Whiteboard | white board, dry erase board
Marker | markers, dry erase marker, sharpie
Highlighter
Stapler remover | staple remover
Staples
Coffee maker | coffee machine, coffee pot, keurig, espresso machine
Water cooler | water dispenser
Trash can | wastebasket, garbage can, bin, waste bin, trash bin, wastepaper basket
Calendar | desk calendar, wall calendar
Clock | wall clock
Notebook
Notepad | legal pad, writing pad
Envelope | envelopes
Binder | ring binder, three ring binder
Rubber band | rubber bands, elastic band
Hole punch | hole puncher, three hole punch
Eraser
Ruler
Lamp | desk lamp
Mug | coffee mug, coffee cup, cup
Shredder | paper shredder
Fax machine | fax
Projector
Conference table | meeting table
Cubicle
Plant | office plant, potted plant
Microwave
Refrigerator | fridge
Vending machine
Push pin | thumbtack, thumb tack, push pins, drawing pin
Bulletin board | cork board, corkboard, pin board
Clipboard
ID badge | badge, name badge, employee badge
Lanyard
Key card | keycard, access card
Headset
Headphones | earphones, earbuds
Webcam
Speaker | speakers
Router | wifi router
Charger | phone charger, laptop charger
USB drive | flash drive, thumb drive, usb stick, memory stick
Extension cord
Power strip | surge protector
Mouse pad | mousepad
Desk organizer
Pen holder | pencil cup, pen cup
Inbox tray | in tray, letter tray, paper tray, in box
Paperweight
Label maker
Laminator
Scanner
Tablet | ipad
Correction fluid | white out, wite out, liquid paper, tippex
Glue stick | glue
Letter opener
Business card | business cards
Rolodex
Planner | day planner, agenda, diary
Rubber stamp | stamp
Ink pad | stamp pad
Pencil sharpener | sharpener
Binder clip | bulldog clip, binder clips
Tape dispenser
Packing tape
File box | bankers box, storage box
Index card | index cards
Desk mat | blotter, desk blotter
Name plate | nameplate, desk plate
Picture frame | photo frame
Stress ball
Trophy | award, plaque
Bookshelf | bookcase
Book | books
Dictionary
Coat rack | coat stand, hat stand
Umbrella stand
Blinds | window blinds
Air conditioner | ac, air conditioning
Thermostat
Fan | desk fan
Space heater | heater
Kettle | electric kettle
Toaster
Paper towels | paper towel
Tissues | tissue box, kleenex
Hand sanitizer
Water bottle
Fire extinguisher
First aid kit
Smoke detector | smoke alarm
Exit sign
Security camera | cctv
Reception desk | front desk
Time clock | punch clock
Safe
Keys | key
Mailbox | mail slot, pigeonhole
Postage meter
Globe
Painting | artwork, art
Server | server rack
Ethernet cable | network cable
HDMI cable
Docking station
Microphone | mic
Speakerphone | conference phone
Television | tv
Remote control | remote
Presentation clicker | clicker
Laser pointer
Flip chart
Easel
Podium | lectern
Ink cartridge | printer ink
Toner
Paper cutter | guillotine
Binding machine
Standing desk
Footrest
Monitor stand
Couch | sofa
Rug | carpet
Window
Door
Elevator | lift
Cabinet | cupboard
Drawer | desk drawer
Recycling bin
Coffee table
Hard drive | external hard drive
Cables | cable
Coaster
Whiteboard eraser
Magnets | magnet
Hanging folder | hanging file
Expanding file | accordion folder
Envelope moistener
Pen refill
Mechanical pencil
Fountain pen
Gel pen
Crayons | crayon
Colored pencils | colored pencil
Sticky tabs | page flags
Hole reinforcements
Badge reel
Petty cash box | cash box
Postal scale
Wireless charger
Ergonomic chair
Wrist rest
Privacy screen
Ring light
Fax paper
Carbon paper
Typewriter
Dictaphone
Pager
"""

POISON = """Rattlesnake
Cobra
Black widow | black widow spider
Scorpion
Jellyfish
Box jellyfish | sea wasp
Poison dart frog | poison arrow frog, dart frog
Pufferfish | blowfish, fugu, puffer fish, puffer
King cobra
Black mamba
Bee | honeybee, honey bee
Wasp
Hornet
Brown recluse | brown recluse spider, recluse spider
Tarantula
Stingray
Blue-ringed octopus | blue ringed octopus
Stonefish
Lionfish
Komodo dragon
Gila monster
Platypus
Fire ant | fire ants
Viper
Copperhead
Cottonmouth | water moccasin
Coral snake
Sea snake
Inland taipan | taipan, fierce snake
Eastern brown snake | brown snake
Cane toad
Toad
Portuguese man o' war | man o war, portuguese man of war, man of war, bluebottle
Cone snail | cone shell
Centipede
Funnel-web spider | funnel web spider, sydney funnel web
Brazilian wandering spider | wandering spider, banana spider
Redback spider | redback
Tiger snake
Death adder
Puff adder
Gaboon viper
Saw-scaled viper | saw scaled viper, carpet viper
Russell's viper | russells viper
Boomslang
Fer-de-lance | fer de lance
Bushmaster
Krait
Green mamba
Spitting cobra
Diamondback rattlesnake | eastern diamondback, western diamondback, diamondback
Sidewinder
Mojave rattlesnake | mojave green
Adder | european adder, common adder
Asp | egyptian cobra
Pit viper
Fire salamander | salamander
Rough-skinned newt | newt, rough skinned newt
Golden poison frog
Yellow jacket | yellowjacket
Asian giant hornet | murder hornet, giant hornet
Killer bee | africanized bee
Bumblebee | bumble bee
Bullet ant
Velvet ant
Tarantula hawk
Deathstalker scorpion | deathstalker
Arizona bark scorpion | bark scorpion
Fat-tailed scorpion
Emperor scorpion
Giant desert centipede
Millipede
Puss caterpillar
Saddleback caterpillar
Monarch butterfly | monarch
Blister beetle
Assassin bug
Kissing bug
Sea urchin
Crown-of-thorns starfish | crown of thorns, crown of thorns starfish
Fire coral
Sea anemone | anemone
Irukandji jellyfish | irukandji
Lion's mane jellyfish | lions mane jellyfish, lions mane
Blue dragon | glaucus, sea swallow, blue sea slug
Nudibranch | sea slug
Flower urchin
Scorpionfish | scorpion fish
Weever fish | weever
Toadfish
Stargazer
Sea krait
Boxfish
Porcupinefish | porcupine fish
Greenland shark
Slow loris | loris
Short-tailed shrew | shrew
Solenodon
Hooded pitohui | pitohui
Spur-winged goose
Mexican beaded lizard | beaded lizard
Eastern newt
Mozambique spitting cobra
Indian cobra
Cape cobra
Rinkhals | ringhals
Horned viper
Rhinoceros viper
Golden lancehead | lancehead
Jararaca
Malayan pit viper
Habu
Mamushi
Banded krait
Common krait
Red-bellied black snake | red bellied black snake
Mulga snake | king brown
Coastal taipan
Dugite
Massasauga
Timber rattlesnake
Pygmy rattlesnake
Twig snake | vine snake
Tiger keelback | keelback
Hobo spider
Yellow sac spider | sac spider
Six-eyed sand spider | six eyed sand spider
Mouse spider
Wolf spider
Jack jumper ant
Harvester ant
Paper wasp
Cicada killer
Textile cone snail
Geography cone snail
Striped catfish | catfish
Moray eel | moray
Brown widow
Mediterranean black widow
False widow spider | false widow
Chilean recluse
"""

SHORT = """Cat
Dog
Cow
Pig
Horse
Sheep
Goat
Mouse | mice
Rat
Lion
Tiger
Bear
Wolf
Fox
Deer
Zebra
Camel
Llama
Panda
Koala
Otter
Moose
Bison
Hippo
Rhino
Eagle
Hawk
Owl
Crow
Duck
Goose
Swan
Dove
Robin
Finch
Wren
Crane
Stork
Heron
Quail
Emu
Kiwi
Raven
Gull
Tern
Shark
Whale
Seal
Squid
Crab
Clam
Snail
Slug
Frog
Toad
Newt
Snake
Cobra
Viper
Adder
Mamba
Gecko
Skink
Ant
Bee
Wasp
Fly
Moth
Flea
Tick
Louse | lice
Gnat
Mite
Worm
Lemur
Sloth
Bat
Ape
Chimp
Yak
Ox
Mule
Pony
Hare
Mole
Vole
Shrew
Stoat
Mink
Sable
Dingo
Hyena
Okapi
Tapir
Eland
Kudu
Gnu
Ibex
Oryx
Elk
Lynx
Puma
Civet
Genet
Coati
Quoll
Skunk
Hyrax
Dhole
Eel
Cod
Carp
Tuna
Bass
Pike
Perch
Trout
Sole
Ray
Skate
Koi
Guppy
Betta
Tetra
Molly
Smelt
Hake
Bream
Roach
Chub
Gar
Char
Orca
Prawn
Krill
Coral
Leech
Aphid
Midge
Egret
Ibis
Rhea
Kite
Kea
Loon
Auk
Macaw
Lory
Myna
Rook
Jay
Lark
Snipe
Stilt
Grebe
Eider
Teal
Coot
Booby
Skua
Dodo
Moa
Junco
Vireo
Pipit
Swift
Boa
Asp
Croc
Gator
Krait
Anole
Agama
Tegu
Olm
Liger
Boar
Hog
Bull
Sika
Gaur
Zebu
Takin
Saola
Tahr
Addax
Bongo
Nyala
Topi
Kob
Cavy
Degu
Coypu
Paca
Pika
Loris
Conch
Snook
Goby
Dab
Sprat
Ling
Shad
Tit
Shag
Rail
"""

def rows(text):
    for line in text.strip().splitlines():
        line = line.strip()
        if not line:
            continue
        name, _, al = line.partition("|")
        yield name.strip(), [a.strip() for a in al.split(",") if a.strip()]

def letters(s):
    return len(re.sub(r"[^a-z]", "", s.lower()))

def write(slug, text, check=None):
    items = list(rows(text))
    seen, out = set(), []
    for n, al in items:
        k = re.sub(r"[^a-z0-9]", "", n.lower())
        if k in seen:
            print(slug, "dup", n); continue
        if check and not check(n, al):
            print(slug, "too long", n, al); continue
        seen.add(k)
        out.append((n, al))
    N = len(out)
    lines = [f"# {slug}: Name | alias = rating (1 common .. 100 rare). Ratings follow list order."]
    for i, (n, al) in enumerate(out):
        r = round(1 + 97 * i / max(1, N - 1), 2)
        lines.append(f"{n}{' | ' + ', '.join(al) if al else ''} = {r:g}")
    Path(f"data/answers/{slug}.txt").write_text("\n".join(lines) + "\n", encoding="utf8")
    print(slug, N)

write("office-objects", OFFICE)
write("poisonous-animals", POISON)
write("short-animals", SHORT, check=lambda n, al: letters(n) <= 5 and all(letters(a) <= 5 for a in al))
