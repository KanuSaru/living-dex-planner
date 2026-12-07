"""The site's addresses, one static page each, made from src/index.html at build time.

    /            the planner, in English          /es/         the planner, in Spanish
    /about/      About and FAQ, in English        /es/about/   About and FAQ, in Spanish

The same scheme as erickdonado.com. Each page carries its own title, description, canonical address, links to
its other-language version (hreflang), link-preview text and image, and structured data, so search engines and
AI assistants that don't run JavaScript read the right language. The app itself is the same on all four: it reads
the language and About from the address and moves between them without reloading.
"""
import html as H
import json
import re

# (served path, language, About?) in sitemap order
PAGES = [('', 'en', False), ('es/', 'es', False), ('about/', 'en', True), ('es/about/', 'es', True)]

TEXT = {
    ('en', False): {
        'title': 'Living Dex Planner: Pokémon Gen 1 to 5 and HOME',
        'description': 'Plan a living dex in any Pokémon game from Red and Blue to Black 2 and White 2, or Pokémon HOME: every encounter, evolution and form, in the quickest route.',
        'og': 'One of every Pokémon in your boxes, planned across the games you own: Red and Blue to Black 2 and White 2, and Pokémon HOME. Free, in English and Spanish.',
    },
    ('es', False): {
        'title': 'Living Dex Planner: Pokémon de la 1.ª a la 5.ª generación y HOME',
        'description': 'Planifica una Living Dex en cualquier juego, de Rojo y Azul a Negro 2 y Blanco 2, o en Pokémon HOME: cada encuentro, evolución y forma, en la ruta más rápida.',
        'og': 'Uno de cada Pokémon en tus cajas, planificado con los juegos que tienes: de Rojo y Azul a Negro 2 y Blanco 2, y Pokémon HOME. Gratis, en español e inglés.',
    },
    ('en', True): {
        'title': 'About Living Dex Planner: how it works and FAQ',
        'description': 'What Living Dex Planner does, the Pokémon games it covers from Red and Blue to Black 2 and White 2 and HOME, and answers to common questions.',
        'og': 'How Living Dex Planner plans one of every Pokémon across the games you own, the games it covers, and answers to common questions.',
    },
    ('es', True): {
        'title': 'Sobre Living Dex Planner: cómo funciona y preguntas frecuentes',
        'description': 'Qué hace Living Dex Planner, los juegos de Pokémon que incluye, de Rojo y Azul a Negro 2 y Blanco 2 y HOME, y respuestas a las preguntas frecuentes.',
        'og': 'Cómo Living Dex Planner planifica uno de cada Pokémon con los juegos que tienes, qué juegos incluye y respuestas a las preguntas frecuentes.',
    },
}
IMAGE = {'en': 'og.png', 'es': 'og-es.png'}
IMAGE_ALT = {
    'en': 'Living Dex Planner: a Pokémon HOME style PC box with the first 30 Pokémon, 20 of them boxed',
    'es': 'Living Dex Planner: una caja del PC al estilo de Pokémon HOME con los primeros 30 Pokémon, 20 de ellos guardados',
}
LOCALE = {'en': 'en_US', 'es': 'es_ES'}
STATIC = {  # text the app replaces once it runs; written here for crawlers and for the first paint
    'es': [('>Skip to content<', '>Saltar al contenido<'), ('>Loading…<', '>Cargando…<'),
           ('This planner needs JavaScript. The section above explains what it does.',
            'Este planificador necesita JavaScript. La sección de arriba explica qué hace.')],
}


def path_for(lang, about):
    return ('es/' if lang == 'es' else '') + ('about/' if about else '')


def visible_faq(page_html, lang):
    """The questions and answers shown in the About section in this language, as plain text."""
    block = re.search(rf'<div class="about-in" lang="{lang}"[^>]*>.*?</div>\s*</div>', page_html, re.S).group(0)
    return [(H.unescape(q), H.unescape(a)) for q, a in re.findall(r'<summary>(.*?)</summary><p>(.*?)</p>', block)]


def _sub(pattern, repl, text, flags=0):
    out, n = re.subn(pattern, repl, text, flags=flags)
    assert n == 1, f'expected one match for {pattern!r}, found {n}'
    return out


def _meta(page, attr, name, value):
    return _sub(rf'(<meta {attr}="{re.escape(name)}" content=")[^"]*(">)', lambda m: m.group(1) + H.escape(value) + m.group(2), page)


def render_page(src_html, path, lang, about, site):
    """The page served at site/<path>, from the source page."""
    t = TEXT[(lang, about)]
    url = f'{site}/{path}'
    other = f'{site}/{path_for("es" if lang == "en" else "en", about)}'
    en_url, es_url = (url, other) if lang == 'en' else (other, url)
    page = src_html
    page = _sub(r'<html lang="[a-z]+"', f'<html lang="{lang}"', page)
    if path:  # the files are one or two folders down: resolve css/, js/, data/ and the rest against the root
        page = _sub(r'(<meta charset="utf-8">)', r'\1' + f'\n<base href="{"../" * path.count("/")}">', page)
    page = _sub(r'<title>.*?</title>', f'<title>{H.escape(t["title"])}</title>', page)
    page = _meta(page, 'name', 'description', t['description'])
    page = _sub(r'(<link rel="canonical" href=")[^"]*(">)', lambda m: m.group(1) + url + m.group(2), page)
    for hl, href in (('en', en_url), ('es', es_url), ('x-default', en_url)):
        page = _sub(rf'(<link rel="alternate" hreflang="{hl}" href=")[^"]*(">)', lambda m, h=href: m.group(1) + h + m.group(2), page)
    for attr, name, value in (
        ('property', 'og:title', t['title'] if about else 'Living Dex Planner'),
        ('property', 'og:description', t['og']),
        ('property', 'og:url', url),
        ('property', 'og:image', f'{site}/{IMAGE[lang]}'),
        ('property', 'og:image:alt', IMAGE_ALT[lang]),
        ('property', 'og:locale', LOCALE[lang]),
        ('property', 'og:locale:alternate', LOCALE['es' if lang == 'en' else 'en']),
        ('name', 'twitter:title', t['title'] if about else 'Living Dex Planner'),
        ('name', 'twitter:description', t['og']),
        ('name', 'twitter:image', f'{site}/{IMAGE[lang]}'),
        ('name', 'twitter:image:alt', IMAGE_ALT[lang]),
    ):
        page = _meta(page, attr, name, value)
    # blocks written in both languages (About, footer): show this page's
    page = re.sub(r'<(\w+)([^>]*?) data-block-lang="(en|es)"(?: hidden)?>',
                  lambda m: f'<{m.group(1)}{m.group(2)} data-block-lang="{m.group(3)}"{"" if m.group(3) == lang else " hidden"}>', page)
    if about:  # About in place of the planner, already before the app starts
        page = _sub(r'<section class="about" id="about"', '<section class="about shown" id="about"', page)
        page = _sub(r'<div class="wrap" id="wrap">', '<div class="wrap" id="wrap" hidden>', page)
    for a, b in STATIC.get(lang, []):
        page = _sub(re.escape(a), b, page)
    # structured data: the site and the app on every page, plus this page, and its FAQ on About
    m = re.search(r'(<script type="application/ld\+json">\n)(.*?)(\n</script>)', page, re.S)
    ld = json.loads(m.group(2))
    ld['@graph'].append({'@type': 'AboutPage' if about else 'WebPage', '@id': url, 'url': url, 'name': t['title'],
                         'description': t['description'], 'inLanguage': lang, 'isPartOf': {'@id': f'{site}/#website'},
                         **({} if about else {'mainEntity': {'@id': f'{site}/#app'}})})
    if about:
        ld['@graph'].append({'@type': 'FAQPage', '@id': f'{url}#faq', 'inLanguage': lang, 'isPartOf': {'@id': url},
                             'mainEntity': [{'@type': 'Question', 'name': q, 'acceptedAnswer': {'@type': 'Answer', 'text': a}}
                                            for q, a in visible_faq(page, lang)]})
    text = json.dumps(ld, ensure_ascii=False, indent=1).replace('</', '<\\/')
    page = page[:m.start(2)] + text + page[m.end(2):]
    return page


def sitemap(site, today):
    """Every page, each listing its English and Spanish versions (hreflang), English as the default."""
    urls = ''
    for path, _, about in PAGES:
        en, es = f'{site}/{path_for("en", about)}', f'{site}/{path_for("es", about)}'
        urls += (f'  <url>\n    <loc>{site}/{path}</loc>\n    <lastmod>{today}</lastmod>\n'
                 f'    <xhtml:link rel="alternate" hreflang="en" href="{en}"/>\n'
                 f'    <xhtml:link rel="alternate" hreflang="es" href="{es}"/>\n'
                 f'    <xhtml:link rel="alternate" hreflang="x-default" href="{en}"/>\n  </url>\n')
    return ('<?xml version="1.0" encoding="UTF-8"?>\n'
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n'
            f'{urls}</urlset>\n').replace('&', '&amp;')
