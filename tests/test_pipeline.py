"""Checks on the build pipeline and the data it produced. Run: python3 -m unittest discover -s tests"""
import copy
import html
import re
import json
import os
import unittest

from pipeline import config as C
from pipeline import l10n, validate
from pipeline.bundle import bundle

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GEN = os.path.join(ROOT, 'generated')


def load(game):
    with open(os.path.join(GEN, 'data', f'{game}.json'), encoding='utf-8') as f:
        return json.load(f)


class ConditionParsing(unittest.TestCase):
    def test_known_conditions(self):
        self.assertEqual(C.parse_condition('swarm-yes', 'sinnoh')[0], {'k': 'swarm'})
        self.assertEqual(C.parse_condition('slot2-ruby', 'sinnoh'), ({'k': 'slot2', 'v': 'ruby'}, 9, 'gba'))
        self.assertEqual(C.parse_condition('johto-safari-blocks-peak-min-21', 'johto')[0], {'k': 'safari', 'v': 'peak', 'n': 21})
        self.assertEqual(C.parse_condition('item-helix-fossil', 'johto')[1], 9)
        self.assertIsNone(C.parse_condition('time-night', 'sinnoh'))
        self.assertIsNone(C.parse_condition('story-progress-before-national-dex', 'sinnoh'))

    def test_unknown_condition_raises(self):
        with self.assertRaises(KeyError):
            C.parse_condition('story-progress-something-new', 'sinnoh')


class Localisation(unittest.TestCase):
    def test_spanish_sub_areas(self):
        en_to_es = {'Jubilife City': 'Ciudad Jubileo'}
        self.assertEqual(l10n.sub_es('south, towards Jubilife City', en_to_es), 'sur, hacia Ciudad Jubileo')
        self.assertEqual(l10n.sub_es('B1F left', en_to_es), 'B1F izquierda')
        self.assertEqual(l10n.sub_es('1F Road 207', en_to_es), '1F, Ruta 207')
        self.assertIsNone(l10n.sub_es('somewhere new', en_to_es))

    def test_routes(self):
        self.assertEqual(l10n.location_es('sinnoh-sea-route-230'), 'Ruta 230')
        self.assertEqual(l10n.location_es('kanto-route-1'), 'Ruta 1')


class GeneratedData(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not os.path.exists(os.path.join(GEN, 'data', 'platinum.json')):
            raise unittest.SkipTest('run the data build first')

    def test_validation_passes(self):
        for gid in C.GAMES:
            errors = []
            validate.check_game(gid, load(gid), errors)
            self.assertEqual(errors, [], gid)

    def test_validation_catches_shrunken_or_broken_data(self):
        d = load('platinum')
        broken = copy.deepcopy(d)
        broken['species'] = broken['species'][:400]
        broken['areas'][0]['st'] = 42
        broken['species'][399]['e'] = [{'a': 1, 'm': 'teleport', 'lv': [1, 1], 't': {'m': 1, 'd': 1, 'n': 1}}]
        errors = []
        validate.check_game('platinum', broken, errors)
        text = '\n'.join(errors)
        self.assertIn('expected species', text)
        self.assertIn('outside', text)
        self.assertIn('unknown method teleport', text)

    def test_regional_dex_sizes(self):
        self.assertEqual(load('platinum')['game']['regionalSize'], 210)
        self.assertEqual(load('diamond')['game']['regionalSize'], 151)
        self.assertEqual(load('heartgold')['game']['regionalSize'], 256)

    def test_version_exclusives(self):
        has = lambda g, sid: any(s['id'] == sid and s.get('e') for s in load(g)['species'])  # noqa: E731
        self.assertTrue(has('heartgold', 56))   # Mankey
        self.assertFalse(has('soulsilver', 56))
        self.assertTrue(has('soulsilver', 52))  # Meowth
        self.assertFalse(has('heartgold', 52))

    def test_forms(self):
        pt = {f['key']: f for f in load('platinum')['forms']}
        self.assertEqual(sum(1 for k in pt if k.startswith('unown-')), 28)
        self.assertIn('rotom-heat', pt)
        self.assertEqual(pt['shaymin-sky'].get('nobox'), 1)
        self.assertNotIn('castform-sunny', pt)
        self.assertNotIn('arceus-unknown', pt)
        dp = {f['key'] for f in load('diamond')['forms']}
        self.assertNotIn('rotom-heat', dp)
        hg = {f['key'] for f in load('heartgold')['forms']}
        self.assertIn('pichu-spiky-eared', hg)

    def test_gen3_games(self):
        self.assertEqual(load('emerald')['game']['regionalSize'], 202)
        self.assertEqual(load('firered')['game']['regionalSize'], 151)
        unown = [f for f in load('emerald')['forms'] if not f['def']]
        self.assertEqual(len(unown), 27)  # no wild Unown in Hoenn: the letters come from FireRed/LeafGreen
        self.assertTrue(all(f['ext'] == 'trade' for f in unown))
        self.assertEqual({h['k'] for f in load('firered')['forms'] for h in f['how']} - {'default'}, {'tanoby'})
        self.assertFalse(any(f['sp'] == 386 for f in load('firered')['forms']), 'Gen 3 shows Deoxys in one form only')
        espeon = next(s for s in load('firered')['species'] if s['id'] == 196)
        self.assertTrue(all(ev.get('ext') == 'trade' for ev in espeon['ev']), 'no clock in FireRed')
        deoxys = next(s for s in load('emerald')['species'] if s['id'] == 386)
        self.assertTrue(all('event' in e.get('ext', []) for e in deoxys['e']), 'Birth Island needs an event ticket')

    def test_index_marks_main_games(self):
        with open(os.path.join(GEN, 'data', 'index.json'), encoding='utf-8') as f:
            index = json.load(f)
        self.assertTrue(all(g['main'] for g in index['games']))
        self.assertEqual(len(index['games']), 21)
        self.assertEqual([g['id'] for g in index['games'] if g.get('home')], ['home'])

    def test_every_generation(self):
        self.assertEqual(len(load('red')['species']), 151)
        self.assertEqual(len(load('gold')['species']), 251)
        self.assertEqual(len(load('black2')['species']), 649)
        self.assertEqual(len(load('home')['species']), 1025)
        self.assertIsNone(load('red')['game']['dayCareStage'])
        self.assertEqual(load('red')['game']['boxes'], {'size': 20, 'cols': 5, 'count': 12})
        self.assertEqual(load('home')['game']['boxes']['count'], 200)
        pikachu = next(s for s in load('red')['species'] if s['id'] == 25)
        self.assertNotIn('f', pikachu, 'Pichu is not in Gen 1')
        crystal = {s['id']: s for s in load('crystal')['species']}
        self.assertEqual(crystal[251]['e'][0]['ext'], ['vc'])
        b2 = {f['key']: f for f in load('black2')['forms']}
        self.assertEqual(b2['basculin-blue-striped']['how'], [{'k': 'wild'}])
        self.assertEqual(b2['deerling-winter'].get('nobox'), 1)
        self.assertNotIn('pichu-spiky-eared', b2)
        home = {f['key']: f for f in load('home')['forms']}
        self.assertNotIn('deerling-winter' in home and home['deerling-winter'].get('nobox'), [1])
        self.assertEqual(home['arceus-fire'].get('nobox'), 1)

    def test_unknown_areas_are_merged(self):
        for g in ('black', 'black2'):
            self.assertFalse(any('unknown' in a.get('sub', {}).get('en', '').lower() for a in load(g)['areas']), g)

    def test_unova_names(self):
        self.assertEqual(l10n.location_es('unova-route-4'), 'Ruta 4')
        self.assertEqual(l10n.location_es('castelia-city'), 'Ciudad Porcelana')
        self.assertEqual(l10n.sub_es('Hidden Grotto – Pond', {}), 'Claro oculto – estanque')

    def test_drifloon_friday_in_platinum(self):
        drifloon = next(s for s in load('platinum')['species'] if s['id'] == 425)
        self.assertIn({'k': 'weekday', 'v': 'friday'}, drifloon['e'][0]['req'])


class Bundler(unittest.TestCase):
    def test_bundles_the_app(self):
        js = bundle(os.path.join(ROOT, 'src', 'js'), 'app.js')
        self.assertIn("__m['planner.js']", js)
        self.assertNotRegex(js, r'(?m)^\s*(import|export)\s')
        self.assertLess(js.index("__m['i18n.js'] ="), js.index("__m['app.js'] ="))



class SeoAndPreview(unittest.TestCase):
    """The four pages, link previews, structured data and crawler files stay correct and in step with the visible page."""
    SITE = 'https://example.org'

    @classmethod
    def setUpClass(cls):
        from pipeline.pages import PAGES, render_page
        with open(os.path.join(ROOT, 'src', 'index.html'), encoding='utf-8') as f:
            src = f.read()
        cls.pages = {path: (lang, about, render_page(src, path, lang, about, cls.SITE)) for path, lang, about in PAGES}

    @staticmethod
    def meta(page, attr, name):
        m = re.search(rf'<meta {attr}="{re.escape(name)}" content="([^"]*)">', page)
        assert m, name
        return html.unescape(m.group(1))

    @staticmethod
    def ld(page):
        return json.loads(re.search(r'<script type="application/ld\+json">(.*?)</script>', page, re.S).group(1))['@graph']

    def test_each_page_names_its_address_language_and_other_version(self):
        for path, (lang, about, page) in self.pages.items():
            with self.subTest(path=path):
                url = f'{self.SITE}/{path}'
                self.assertIn(f'<html lang="{lang}"', page)
                self.assertIn(f'<link rel="canonical" href="{url}">', page)
                self.assertEqual(self.meta(page, 'property', 'og:url'), url)
                en = f'{self.SITE}/' + ('about/' if about else '')
                es = f'{self.SITE}/es/' + ('about/' if about else '')
                self.assertIn(f'hreflang="en" href="{en}"', page)
                self.assertIn(f'hreflang="es" href="{es}"', page)
                self.assertIn(f'hreflang="x-default" href="{en}"', page)
                # pages in a folder resolve css/, js/ and data/ against the root
                self.assertEqual('<base href="' in page, bool(path))
                if path:
                    self.assertIn(f'<base href="{"../" * path.count("/")}">', page)
                # this page's language is the one shown in the About section and the footer
                self.assertRegex(page, rf'<div class="about-in" lang="{lang}" data-block-lang="{lang}">')
                self.assertNotRegex(page, rf'data-block-lang="{lang}" hidden')
                self.assertEqual('class="about shown"' in page, about)

    def test_preview_images_are_absolute_and_1200_by_630(self):
        for path, (lang, _, page) in self.pages.items():
            name = 'og-es.png' if lang == 'es' else 'og.png'
            for attr, key in (('property', 'og:image'), ('name', 'twitter:image')):
                self.assertEqual(self.meta(page, attr, key), f'{self.SITE}/{name}')
            self.assertEqual((self.meta(page, 'property', 'og:image:width'), self.meta(page, 'property', 'og:image:height')), ('1200', '630'))
        for name in ('og.png', 'og-es.png'):
            with open(os.path.join(ROOT, 'src', name), 'rb') as f:
                head = f.read(24)
            self.assertEqual(head[:8], b'\x89PNG\r\n\x1a\n')
            self.assertEqual((int.from_bytes(head[16:20], 'big'), int.from_bytes(head[20:24], 'big')), (1200, 630), name)

    def test_descriptions_fit_in_search_results(self):
        for path, (_, _, page) in self.pages.items():
            self.assertLessEqual(len(self.meta(page, 'name', 'description')), 160, path)
            self.assertLessEqual(len(re.search(r'<title>(.*?)</title>', page).group(1)), 70, path)

    def test_faq_structured_data_matches_the_visible_questions(self):
        from pipeline.pages import visible_faq
        counts = set()
        for path, (lang, about, page) in self.pages.items():
            faq = [g for g in self.ld(page) if g['@type'] == 'FAQPage']
            if not about:
                self.assertEqual(faq, [], f'{path}: the FAQ is not on this page')
                continue
            shown = visible_faq(page, lang)
            self.assertTrue(shown)
            self.assertEqual([(q['name'], q['acceptedAnswer']['text']) for q in faq[0]['mainEntity']], shown, path)
            self.assertEqual(faq[0]['inLanguage'], lang)
            counts.add(len(shown))
        self.assertEqual(len(counts), 1, 'English and Spanish FAQs differ in length')

    def test_sitemap_lists_every_page_with_both_languages(self):
        from xml.etree import ElementTree
        from pipeline.pages import sitemap
        root = ElementTree.fromstring(sitemap('https://example.org', '2026-01-01'))
        ns = {'s': 'http://www.sitemaps.org/schemas/sitemap/0.9', 'x': 'http://www.w3.org/1999/xhtml'}
        self.assertEqual([u.text for u in root.findall('s:url/s:loc', ns)],
                         ['https://example.org/', 'https://example.org/es/', 'https://example.org/about/', 'https://example.org/es/about/'])
        for u in root.findall('s:url', ns):
            self.assertEqual(len(u.findall('x:link', ns)), 3)

    def test_llms_txt_links_are_absolute(self):
        with open(os.path.join(ROOT, 'src', 'llms.txt'), encoding='utf-8') as f:
            text = f.read()
        self.assertTrue(text.startswith('# Living Dex Planner\n'))
        for url in re.findall(r'https?://\S+', text):
            self.assertTrue(url.startswith('https://'), url)
        self.assertNotIn('?lang=', text)

    def test_crawler_files_are_written_but_not_cached_offline(self):
        """robots.txt and the rest are served, kept out of the offline cache, and a new day doesn't change the cache version."""
        import contextlib
        import datetime
        import io
        import tempfile
        from unittest import mock
        from pipeline import build_site
        with tempfile.TemporaryDirectory() as tmp:
            gen = os.path.join(tmp, 'gen')
            for d in ('data', 'sprites'):
                os.makedirs(os.path.join(gen, d))

            def build(day):
                out = os.path.join(tmp, 'site')
                with mock.patch.object(build_site, 'date', mock.Mock(today=lambda: day)), contextlib.redirect_stdout(io.StringIO()):
                    build_site.main([os.path.join(ROOT, 'src'), gen, out])
                with open(os.path.join(out, 'sw.js'), encoding='utf-8') as f:
                    sw = f.read()
                with open(os.path.join(out, 'robots.txt'), encoding='utf-8') as f:
                    self.assertIn('Sitemap: https://', f.read())
                return sw

            first = build(datetime.date(2026, 1, 1))
            for path in ('es/', 'about/', 'es/about/'):
                self.assertTrue(os.path.exists(os.path.join(tmp, 'site', path, 'index.html')), path)
                self.assertIn(f'"{path}"', first)
            for name in build_site.NOT_OFFLINE:
                self.assertTrue(os.path.exists(os.path.join(tmp, 'site', name)), name)
                self.assertNotIn(f'"{name}"', first)
            self.assertEqual(first, build(datetime.date(2026, 1, 2)))


if __name__ == '__main__':
    unittest.main()
