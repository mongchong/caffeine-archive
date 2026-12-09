# 외부 라이브러리 (사이트 안에 고정)

CDN에서 바로 불러오면 CDN 파일이 바뀌거나 오염됐을 때 그 코드가 로그인한 사람(운영자 포함) 권한으로 실행돼서,
정확한 버전을 받아 여기 둠. 폴더 이름에 버전이 들어 있음.

| 폴더 | 패키지 | 받은 파일 | npm 등록 해시(tarball) |
|---|---|---|---|
| `leaflet-1.9.4/` | `leaflet@1.9.4` (BSD-2) | `dist/leaflet.js`, `dist/leaflet.css`, `dist/images/` | `sha512-nxS1ynzJOmOlHp+iL3FyWqK89GtNL8U8rvlMOsQdTTssxZwCXh8N2NB3GDQOL+YR3XnWyZAxwQixURb+FA74PA==` |
| `supabase-js-2.120.0/` | `@supabase/supabase-js@2.120.0` (MIT) | `dist/umd/supabase.js` | `sha512-OYTEJXaNElU3rx1lyIIsaA2kiGGN0yKDCWRhoYfL528hHyHAjiHaQw8Hulte+xRTaUkYLOCs2USyaGiL9xgRlA==` |

## 올리는 법

```
cd "$(mktemp -d)"
npm pack @supabase/supabase-js@버전          # npm이 등록 해시와 대조해 줌
npm view @supabase/supabase-js@버전 dist.integrity   # 위 표에 적을 값
tar -xzf *.tgz
```

`package/dist/umd/supabase.js`와 `package/LICENSE`를 새 버전 폴더에 넣고, `js/features/reviews.js`의 경로를 바꾸고,
옛 폴더는 지움. 올린 뒤 로그인·후기 쓰기·그룹 담기를 한 번씩 확인.
