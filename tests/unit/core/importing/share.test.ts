import { expect, it } from 'vitest';
import { catalogueTrack } from '../../../../src/core/providers/music-service';
import { exportTags, matchesShareTrack, odesliLinks } from '../../../../src/core/importing/share';
it('accepts supported track links and ignores unrelated URLs and albums', () => {
  expect(odesliLinks({linksByPlatform:{ one:{url:'https://music.yandex.ru/track/1'}, two:{url:'https://music.yandex.ru/album/1'}, three:{url:'https://example.com/song'} }})).toEqual([{service:'ya',url:'https://music.yandex.ru/track/1'}]);
});
it('requires matching recording credits and duration within three seconds', () => {
  const song = catalogueTrack('ya', { id:'1', title:'Example', artist:'A', duration:120 });
  expect(matchesShareTrack(song,{...song,duration:123})).toBe(true);
  expect(matchesShareTrack(song,{...song,duration:124})).toBe(false);
  expect(matchesShareTrack(song,{...song,title:'Example (Live)'})).toBe(false);
  expect(exportTags({...song,album:{title:'Album',year:2024},trackNo:2})).toEqual({title:'Example',artist:'A',album:'Album',date:'2024',track:'2'});
});
