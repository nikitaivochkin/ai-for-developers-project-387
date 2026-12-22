# Changelog

## [0.10.0](https://github.com/nikitaivochkin/ai-for-developers-project-387/compare/v0.9.0...v0.10.0) (2026-12-22)


### Features

* **ci:** проверять актуальность документации календаря через OpenCode ([#57](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/57)) ([#62](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/62)) ([e16fc78](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/e16fc78aad56167198ae571c25aecf37e438bce6))

## [0.9.0](https://github.com/nikitaivochkin/ai-for-developers-project-387/compare/v0.8.0...v0.9.0) (2026-12-22)


### Features

* **calendar:** добавить тему встречи при записи и в расписании ([#25](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/25)) ([#56](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/56)) ([3dbedf7](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/3dbedf7869857a9ffc85c18cf4c0c8f7a4e48258))


### Bug Fixes

* **ci:** увеличить таймаут ручных сессий OpenCode до 90 минут ([#39](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/39)) ([98ba362](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/98ba362d1b137dd1e8d6c5d6ca12830f30e27c73))

## [0.8.0](https://github.com/nikitaivochkin/ai-for-developers-project-387/compare/v0.7.0...v0.8.0) (2026-12-22)


### Features

* **ci:** ограничить запуски OpenCode в PR и объяснять причины остановки ([#40](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/40)) ([18ec9a5](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/18ec9a5fef9e0ab2c46265c801cf48c25173eaeb))
* **ci:** ограничить сессии OpenCode в PR и объяснять остановки ([#40](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/40)) ([125950e](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/125950ef59aebe1dd9ba6b295d486c1910a6c318))
* **ci:** проверять доверенные PR в независимой сессии OpenCode ([#41](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/41)) ([55db3cf](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/55db3cfd11921cf66c586ad72e84671478f0f265))
* **ci:** публиковать результаты тикетов и артефакты проверок PR ([#39](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/39)) ([49f8e29](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/49f8e2956f3eb6567c11be376a90df4f3f0acfbc))
* **ci:** публиковать результаты тикетов и проверки в одном PR ([#42](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/42)) ([1da4251](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/1da4251b5f0d76bc1a6f37a74e344c58a702a99f))
* **ci:** сравнить один тест на базе и кандидате ([#43](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/43)) ([7f7fc30](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/7f7fc30eaf7cc9675e71aa1cdc27467928e0f8ea))


### Bug Fixes

* **ci:** дождаться ответа Vite перед запуском Chromium ([#44](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/44)) ([1373b99](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/1373b99a3dbc8b99b341950f335c6239a9a18b6e))
* **ci:** запускать обязательные проверки на head релизного PR ([#39](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/39)) ([1fbb4eb](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/1fbb4ebe85003317a5b0c0e3b23c35687b2688fb))
* **ci:** защитить авторевью от устаревших повторов и сбоя на эмодзи ([#41](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/41)) ([2894b0b](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/2894b0b3d826461b4dd0a116a823affd3a426935))
* **ci:** останавливать допуск при неполной истории и уточнить диагностику ([#40](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/40)) ([3a30032](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/3a30032ba09eb66b7bf370425d1cf81a457aa845))
* **ci:** отклонять неоднозначные падения assert ([#43](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/43)) ([c759314](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/c7593144c361aa7aceaa76b32c7bb4f5a25f1a4b))
* **ci:** перепроверять источник и сохранять правки владельца при публикации PR ([#42](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/42)) ([ecbd4be](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/ecbd4be17dda864d4dea4eef2cbb32dd1e8e0e8d))
* **ci:** привязать согласование к команде владельца перед публикацией ([#42](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/42)) ([1959e5a](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/1959e5a290cc69550d597cec5a2d897c966d9013))
* **ci:** проверять задачу согласования перед публикацией ([#42](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/42)) ([aa6b3a4](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/aa6b3a4d9c36be3231523d96840e46b83f66047f))
* **ci:** сверять спецификацию с командой владельца ([#42](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/42)) ([91ea730](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/91ea730588e4cc45947bde276d4e8748e4f1e2b4))
* **ci:** учитывать тип правок при выборе сравнения версий ([#43](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/43)) ([d49d35b](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/d49d35b2dffcb7cc770d46c57c3a981d172b98e8))
* **opencode:** исключить релизные PR из авторевью ([#39](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/39)) ([b48b770](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/b48b770ae10e9bfd916d111bb0b27459ade67e5c))
* **opencode:** исключить релизные PR из авторевью ([#39](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/39)) ([0b5179d](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/0b5179defa5a72c86c0e77361204b4276fb032e2))

## [0.7.0](https://github.com/nikitaivochkin/ai-for-developers-project-387/compare/v0.6.2...v0.7.0) (2026-12-21)


### Features

* **ci:** автоматизировать первичный разбор новых обращений через OpenCode ([#34](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/34)) ([1c536a2](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/1c536a2c5e3398d97149278ddac4fcd1e301a272))
* **ci:** автоматизировать первичный разбор новых обращений через OpenCode ([#34](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/34)) ([b0f31c2](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/b0f31c235da1918c67e1cf22f88fc15347e39898))

## [0.6.2](https://github.com/nikitaivochkin/ai-for-developers-project-387/compare/v0.6.1...v0.6.2) (2026-12-21)


### Bug Fixes

* **ci:** разрешить publish менять метки релизного PR ([#15](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/15)) ([25ce8ed](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/25ce8ed76a9d4a55fc7a7b873411a19e6355f088))
* **ci:** увеличить тайм-ауты OpenCode и сообщать причину сбоя ([#27](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/27)) ([475e9a5](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/475e9a5982b578d42440ee795cde1b2a8f5f20a2))
* **ci:** увеличить тайм-ауты OpenCode и сообщать причину сбоя ([#27](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/27)) ([f0f87ca](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/f0f87ca80788a730cf6c6bff7336add2ad1221e5))

## [0.6.1](https://github.com/nikitaivochkin/ai-for-developers-project-387/compare/v0.6.0...v0.6.1) (2026-12-20)


### Bug Fixes

* **booking:** обновлять календарь при возврате во вкладку ([#19](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/19)) ([aae2bab](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/aae2baba8e01e430be8b15fa0b1f7cace2a8ddb0))
* **booking:** обновлять открытые месяцы при возврате во вкладку ([#19](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/19)) ([c954b14](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/c954b14e66a4c7c6a243ba32512668b04444c419))
* **ci:** безопасно возобновлять публикацию проверенного релиза ([#17](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/17)) ([d412ca7](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/d412ca7f910889d8587b51b5fbb237b758f4a4e3))
* **ci:** повторять подготовку релизного PR при продвижении master ([#18](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/18)) ([45d2fdf](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/45d2fdf23a70d37e36ff58d5f8427963b9a9267a))
* **ci:** публиковать релиз после проверки коммита слияния ([#16](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/16)) ([696f532](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/696f53253efd4b35f221d55750e38c941b0e71db))
* **ci:** публиковать релиз только после проверки коммита слияния ([#15](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/15)) ([846f174](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/846f174edf282e20d63f71f2c67facea15e27840))
* **release:** запускать подготовку следующего PR после подтверждения меток ([#15](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/15)) ([c144cff](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/c144cffbe6f9b2426f7246bd6ff76e393295c3c8))
* **release:** проверять событие push, данные GitHub и границы заметок выпуска ([#15](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/15)) ([55ee838](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/55ee838acd66ad8ed270aa3af1ee2f52e98c5b23))

## [0.6.0](https://github.com/nikitaivochkin/ai-for-developers-project-387/compare/v0.5.2...v0.6.0) (2026-12-20)


### Features

* **ci:** выбирать модель OpenCode и показывать расход Go в Actions ([#9](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/9)) ([25ff079](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/25ff079b67de9e58a654a3a6bdfd684da904bdf3))
* **ci:** запускать OpenCode по команде владельца в issue ([#6](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/6)) ([95f49a7](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/95f49a7d3c73b260e34a5c5005b927b6992884da))
* **ci:** передавать OpenCode решения владельца и скиллы проекта ([#7](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/7)) ([91aa017](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/91aa01740477532668e3a3d1ae4f34096193e170))
* **ci:** подключить OpenCode к обсуждениям в GitHub ([#5](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/5)) ([7b82ed3](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/7b82ed375ebd412d026c18435cf5cfba2c0d6264))
* **ci:** публиковать изменения OpenCode в проверенную ветку PR ([#8](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/8)) ([e066aaa](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/e066aaa7e42df5c1875b2aade456e6b6449289d8))


### Bug Fixes

* **ci:** проверять готовность ответа и коммит OpenCode перед отправкой ([#5](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/5)) ([888bbb7](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/888bbb7ca1686140b41a5981391999cc535a197c))

## [0.5.2](https://github.com/nikitaivochkin/ai-for-developers-project-387/compare/v0.5.1...v0.5.2) (2026-12-19)


### Bug Fixes

* **api:** install OpenAPI Generator and Java during setup ([#1](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues/1)) ([f39141a](https://github.com/nikitaivochkin/ai-for-developers-project-387/commit/f39141a4d475e9d9afe947ca795675f18f4a6c40))

## [0.5.1](https://github.com/nikitaivochkin/ai-for-developers-project-386/compare/v0.5.0...v0.5.1) (2026-12-12)


### Bug Fixes

* устранить замечания финального review ([#45](https://github.com/nikitaivochkin/ai-for-developers-project-386/issues/45)) ([ceb7813](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/ceb78134385dad7f303fb137a3e5f344f8387759))

## [0.5.0](https://github.com/nikitaivochkin/ai-for-developers-project-386/compare/v0.4.0...v0.5.0) (2026-12-10)


### Features

* **docker:** запустить календарь по PORT ([#46](https://github.com/nikitaivochkin/ai-for-developers-project-386/issues/46)) ([5dad816](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/5dad816ad1628652c9cd24511c153571df48e7e3))

## [0.4.0](https://github.com/nikitaivochkin/ai-for-developers-project-386/compare/v0.3.0...v0.4.0) (2026-12-08)


### Features

* **meeting-types:** требовать описание нового типа встречи ([#42](https://github.com/nikitaivochkin/ai-for-developers-project-386/issues/42)) ([4cd29cd](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/4cd29cd733d33ca0b4f060153c2d463a71682f6e))


### Bug Fixes

* **booking:** обновлять календарь в московскую полночь ([#43](https://github.com/nikitaivochkin/ai-for-developers-project-386/issues/43)) ([b1fb381](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/b1fb3816a2ca9f6c31559ae683727307b8ac5917))
* **calendar:** согласовать проверку описания и ограничить задержку обновления ([#41](https://github.com/nikitaivochkin/ai-for-developers-project-386/issues/41)) ([eb89197](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/eb89197d37c663c7f51abafd7d22f740053798d8))

## [0.3.0](https://github.com/nikitaivochkin/ai-for-developers-project-386/compare/v0.2.1...v0.3.0) (2026-12-08)


### Features

* **booking:** вынеси подтверждение записи в отдельный шаг ([#38](https://github.com/nikitaivochkin/ai-for-developers-project-386/issues/38)) ([07535d5](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/07535d503caa8035b5b3ac0f21e0c713f6fc27c2))
* **booking:** обнови доступность и открой повторную запись после подтверждения ([#39](https://github.com/nikitaivochkin/ai-for-developers-project-386/issues/39)) ([1e7af23](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/1e7af23ea9061e635b8b4ef087c691a686edab62))
* **booking:** покажи доступность в календаре месяца ([#36](https://github.com/nikitaivochkin/ai-for-developers-project-386/issues/36)) ([da8a9f5](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/da8a9f5f0cd30e3881208c80b95ceafee721089d))
* **booking:** сохрани выбор слота при перелистывании календаря ([#37](https://github.com/nikitaivochkin/ai-for-developers-project-386/issues/37)) ([75784de](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/75784de7bcada9f6c1e55609574c9e16d1fb730f))


### Bug Fixes

* **booking:** уточни подтверждение и обновление доступности ([#35](https://github.com/nikitaivochkin/ai-for-developers-project-386/issues/35)) ([576be59](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/576be596b79963f431336960bad76d160410304c))

## [0.2.1](https://github.com/nikitaivochkin/ai-for-developers-project-386/compare/v0.2.0...v0.2.1) (2026-12-08)


### Bug Fixes

* **checks:** сверять генерацию API с коммитом ([#32](https://github.com/nikitaivochkin/ai-for-developers-project-386/issues/32)) ([db0e8cc](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/db0e8cc9952d241ae43e7a58c9148f745faa7641))

## [0.2.0](https://github.com/nikitaivochkin/ai-for-developers-project-386/compare/v0.1.0...v0.2.0) (2026-12-07)


### Features

* **api:** create meeting types and return problem details ([52e588b](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/52e588be1fee5ea94eb3a25ab45aba231e5f46f9))
* **booking:** confirm guest meetings and recover lost responses ([2e61aff](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/2e61aff40a1b0606beee6dfb2e75f576c2b0fdea))
* **booking:** let guests choose Moscow dates and available times ([37479ee](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/37479ee2d90cf823a7e0d4f20ad36a4f58f35d3b))
* **calendar:** let owners create meeting types ([b3b20f0](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/b3b20f03167d409538594072b83fb0b65b7a947d))
* **calendar:** merge meeting type creation ([#18](https://github.com/nikitaivochkin/ai-for-developers-project-386/issues/18)) ([6595662](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/65956625c62fa1c1b0e74ba8f06514b892d7c533))
* **calendar:** добавить запись на звонок и расписание владельца ([7ddef9c](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/7ddef9c2523ef142eb921d6fb59459fa5d0b7f8c))
* **catalog:** serve guest meeting types through generated API ([5b218e3](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/5b218e3f59ce635dc6990976fb8ce4bece2fb185))
* **schedule:** confirm bookings atomically and replay successful requests ([7ec620f](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/7ec620f7d06b94a03900aaac6f85ac556bb16e2e))
* **schedule:** list upcoming meetings in start order ([8c93340](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/8c933408a0acec5c11be4ee9f65a6c5a51461215))
* **schedule:** serve Moscow booking window and free intervals ([c5a8ffb](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/c5a8ffbba3467e72f626e841b349829c75a38938))
* **schedule:** show upcoming calls until their start time ([c7fef9f](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/c7fef9feaa78000c363289ad4b7ed6efcf0c7803))


### Bug Fixes

* **calendar:** align booking validation and recovery with the API contract ([eb4b7ae](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/eb4b7aea19530249b33bd078e4a5ddf1994f20f9))
* **test:** запускать браузерную проверку при работающем dev-сервере ([#31](https://github.com/nikitaivochkin/ai-for-developers-project-386/issues/31)) ([76f2845](https://github.com/nikitaivochkin/ai-for-developers-project-386/commit/76f28452ee58277201378d3a2db88f5e81ab39e4))
