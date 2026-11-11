# Salvage техпроцесса Fleet

Дата: 2026-11-10. Это извлечение действующих правил и предложение переноса,
а не подключённый production workflow. Исходные репозитории не изменялись;
Fleet tasks, расписания, публикации и live quota collection не запускались.

## Источники и границы достоверности

Канонический источник — **репозиторий разработки Fleet**, а не audit runbooks
и не task flow `single/loop/deer/chain`. Это прямо различает [TC-DIRECTOR], строка
11. `fleet-director` найден как repository-local skill, не как managed Fleet
skill: `.agents/skills/fleet-director/SKILL.md`.

Fleet checkout: `/media/blitz/hdd/development/enji-fleet`, чистый `main`.
После `git fetch origin main`: HEAD = origin/main =
`4753f0562012725bb7a9b4446c2d6cae9a49d3dc`, ahead/behind `0/0`.
Ссылки ниже закреплены на этом commit. Production deployment/skill drift не
измерялся; git-правило не объявляется доказанным поведением production.

| ID | Канонический файл и строки | Что извлечено |
| --- | --- | --- |
| [S] | `.agents/skills/fleet-director/SKILL.md:8–99` | Вход роли, события, длительность назначения, acceptance и release |
| [D] | `docs/workflows/director.md:24–273` | Назначения, ownership, квоты, модели, evidence, CI, восстановление, merge |
| [P] | `docs/workflows/development.md:13–99` | Общая схема, условность стадий, выбор gates по diff/consumers |
| [I] | `docs/workflows/implementation.md:20–30` | Реализация, bounded fixes, checkpoints, handoff |
| [T] | `docs/workflows/testing-acceptance.md:24–54` | Независимая проверка can/cannot, настоящий lifecycle, UI, evidence |
| [R] | `docs/workflows/review.md:21–108` | Immutable reviewed SHA, findings loop, сильное финальное review, blockers |
| [A] | `docs/workflows/idea-readiness.md:3–46` | Достаточный scope, отдельная подготовка идеи, устаревшие планы |
| [F] | `docs/workflows/tech-debt.md:47–136` | Finding disposition, границы самостоятельных исправлений, residual decisions |
| [U] | `docs/workflows/utility-observer.md:9–59` | Одно напоминание директору, receipt, pause/resume, отсутствие duty-агента |
| [L] | `docs/workflows/release-observation.md:27–60` | Отдельные deploy/recovery grants, ограниченный observer |
| [Q] | `docs/guides/agent-capacity.md:3–54,56–102,262–290` | Advisory quota snapshot, источники, privacy, freshness и unknown |
| [QC] | `tools/agents/agent_capacity.py:2237–2307`; `Makefile:678–679` | Реальные schema/Make entrypoint; не только текстовая идея |
| [TC-DIRECTOR] | `docs/test-cases/director-sdlc-harness.md:9–23,27–54` | Граница IDE/Fleet Worker и сценарии проверки техпроцесса |

Mapping к фабрике проверен по baseline `project-24-7`
`6a675a85aa848d8569b2b27b19083afa8206c2c2`: `src/config.ts`,
`src/domain/engine.ts`, `src/domain/types.ts`, `src/tools.ts`,
`examples/factory.yaml`. Параллельная итерация `context-bootstrap-jscpd`
не считается завершённой или перепроверенной этим salvage.

## Схема, которую действительно надо переносить

Подготовка рамки → назначение владельцев → реализация → независимое testing
и review с возвратом findings → техническая готовность → личная приёмка
человеком → финализация и свежие gates → guarded merge → owned wrapup.
Для изменений с deploy impact затем: release preflight → **отдельное**
решение на deploy → разрешённая операция → observation → delivered outcome.

Это зависимости, а не обязательный конвейер из одинаковых стадий на любую
задачу ([P]:13–17). Review может начаться раньше окончания CI, но финальный
verdict ждёт полного актуального evidence ([S]:69–76).

В Fleet **нет обязательного отдельного `analysis → spec → design` на каждую
реализацию**. Идея/FAIL готовится отдельным назначением; согласованный bounded
request тоже достаточен. Реализация и review не запускают подготовку заново.
При существенном пробеле возвращается конкретный вопрос владельцу scope,
независимая разрешённая работа продолжается ([A]:5–40).

| Этап | Роль | Вход / контекст | Выход | Gate | Далее / возврат |
| --- | --- | --- | --- | --- | --- |
| Framing, по необходимости | Аналитик / автор scope + пользователь | Проблема, польза, границы, решения, существенные неизвестные | Проверяемые outcomes/non-goals/readiness и принятые ответы | Достаточная рамка; предложение не выдано за решение [A] | К назначению; недостающий продуктовый ответ — человеку |
| Admission / staffing | Координатор | Рамка, actual revision, доступные роли/модели, quota snapshot, owners ресурсов | Назначение: результат, authority, writer/resource scope, проверки, бюджет | Разрешённый scope; capabilities; нет конфликта writer/ресурса [D]:44–114 | Связные независимые назначения; зависимое ждёт |
| Implementation | Worker / профильный разработчик | Scope, owning contracts, consumers, base/head, write grant | Commit/diff, tests, commands+exit, outcomes, IDs, findings, retained resources | Реальные проверки в согласованной рамке; `Done` без evidence недостаточно [I], [D]:65–69 | Testing/review; обычный finding исправляется здесь |
| Testing / live acceptance | Независимый tester | Exact candidate, build/config, can/cannot outcomes, dev и CI evidence | Проверенные сценарии, failures/gaps, CI/live IDs, retained stand | Применимость проверок выбирается независимо; fixture/mock не доказательство live [T]:24–38 | К финальному review; failure — owning worker |
| Review / recheck | Независимый reviewer | Immutable head/base/config, договорённости, actual diff и consumers, evidence, старые findings | Verdict, outcomes, blockers, findings с owner/disposition, reviewed SHA | Нельзя закрыть finding самоотчётом автора; финальное общее review сильного класса [R] | Technical readiness; finding — worker и новый review round |
| Human acceptance | Пользователь, специалист готовит пакет | Показанный scope/revision/build, can/cannot, проверки, ограничения, доступный стенд | Принял / отказ / конкретное изменение договора | Явное решение относится к показанному результату, не будущему изменённому поведению [D]:259–265 | Отказ — worker; принятие — финализация |
| Finalize / merge / wrapup | Координатор + уполномоченный исполнитель | Acceptance, текущий head/base, свежие gates, terminal findings, deploy impact | Verified merge SHA, cleanup dispositions, сохранённое evidence | Expected-head guard; неизвестный исход сначала сверяется; cleanup только после verified MERGED [D]:261–267 | Deployment N/A — завершено; иначе release |
| Release, условно | Release / DevOps + пользователь | Merged range, exact target/config, migrations/consumers/recovery | Предпосылки, отдельный grant, operation/run IDs и observed result | Merge не даёт deploy; recovery/restore/backup не следуют автоматически из deploy [L]:27–40 | Observer; unknown — reconciliation исходной операции |
| Observation, условно | Bounded observer | Разрешённые источники/окно, target/build/config, baseline | Health/progress/lifecycle evidence, диагноз и limitations | Read-only observation не разрешает probe mutation или ремонт; unknown не green [L]:42–60 | Delivery подтверждено либо решение recovery человеком |

## Роли и наша адаптация

- **Coordinator/director:** управляет готовой работой, dependencies, capacity,
  владельцами и переходами. Fleet требует от директора личной технической
  сверки diff/integration ([D]:160–167). В фабрике пользователь уточнил более
  лёгкую роль: техническую сверку поручать verifier/reviewer, координатору
  проверять наличие, актуальность и полномочия evidence через harness.
- **Analyst:** отдельный специалист для недостаточной рамки, с прямым диалогом
  с пользователем. Не превращать каждую rework-петлю в новую подготовку идеи.
- **Worker:** роль назначения, а не конкретная модель; реализация, диагностика,
  документация, DevOps могут быть разными конфигурируемыми ролями.
- **Tester / reviewer:** независимы от автора. Fleet допускает одному
  независимому специалисту последовательно testing и review ([D]:162–165).
  Источник требует сильный финальный класс (Sol/Opus/Fable/Astra), но эти имена
  не равны API IDs ([R]:54–58). В фабрику переносить семантическую политику
  `final-review`, разрешённые классы и живую проверку capabilities/options;
  конкретные списки моделей — конфиг, не константы движка.
- **Observer:** конкретная read-only обязанность с источниками, пределами и
  остановкой; сообщение о проблеме не полномочие на серверный ремонт.
- **Watchdog:** отдельный постоянно дежурящий агент не является текущей нормой
  Fleet. `utility-observer` теперь название файла-совместимости; текущая норма —
  одно расписание T3, напоминающее самому директору ([U]:1–23). Другая
  наблюдательная роль допустима для явно назначенного server/release scope.

Пользователь фабрики выбрал прямые top-level диалоги со специалистами.
Fleet-правило «top-level только по запросу» и реализация child-task handoff
не должны незаметно отменить этот продуктовый выбор. Штатные T3 tools остаются
механизмом диалогов; автоматический T3-клиент здесь не предлагается.

### Уточнение пользователя project-24-7: обязанности координатора

Это **приоритетное правило целевого проекта**, не извлечение из Fleet:
координатор заводит в T3 расписание-будильник; по его ticks либо ответам
специалистов читает состояние фабрики из БД, находит готовые переходы и
запускает нужных специалистов. Назначение состоит из MAKE bootstrap-команды
и направления работы; дополнительный контекст необязателен. Другой предметной
работы координатор не выполняет, кроме обработки вмешательства пользователя.

БД хранит production state; история разговора его не заменяет. Completion
приходит событием: tick не разрешает polling делегированных `task_status` и
не подменяет штатные T3 completion events. Переиспользование и cleanup
T3-расписания допустимы; собственного scheduler фабрика не строит.
Этот документ фиксирует правило, но не создаёт реальное расписание.

## Invariants для кода и политик

| Правило | Источник | Перенос |
| --- | --- | --- |
| Scope/authority/stop condition и owners известны до работы; один writer на shared resource | [D]:44–94 | Assignment contract + resource ownership, не свободный prompt |
| Существенный непокрытый выбор — человеку; обычные обратимые решения внутри рамки — агенту | [A]:24–32; [F]:64–92 | Structured decision request блокирует только зависимую работу |
| Автор реализации не единственный tester/reviewer; finding закрывается независимой повторной проверкой | [D]:160–166; [T]:24; [R]:21 | Разделение identities + finding/recheck records |
| Gate относится к exact revision/config; missing, stale, failed, cancelled и unknown не pass | [P]:72–83; [D]:226–239 | Typed evidence identity и freshness, не один boolean |
| Readiness хранит все исходные outcomes, незакрытое и disposition отсрочки | [D]:35–40 | Один durable readiness ledger; PR — представление, не второй tracker |
| Каждый finding получает evidence, owner, terminal disposition; residual требует принятия человеком | [F]:47–60,122–136 | Finding lifecycle; не автоматическое создание issue из каждого замечания |
| Intent записывается до внешней операции; после unknown сначала исходный ID, затем retry | [D]:242–257; [L]:29–35 | Durable operation receipt; отсутствие ответа не success и не разрешение дублировать |
| Pause/cancel переживает restart; позднее событие не возобновляет работу | [D]:239–255; [U]:48–55 | Durable hold и явное resume; запрет новых зависимых действий |
| Technical readiness, human acceptance, merged и delivered release — разные факты | [D]:259–273; [L]:27–40 | Отдельные gates/records; `acceptance.record` агента не human grant |
| Cleanup проверяет ownership, consumers и retention; rollback не предполагается от cancel | [D]:124–133,240,267 | Resource dispositions, отдельная authority на разрушительные действия |

Числа Fleet не становятся глобальными константами: ≤10 child, 5–10 минут
напоминания, двухчасовое перечитывание, 25 минут до проверки длительности,
5 минут post-release metrics — настройки исходного процесса ([S], [D], [L]).
Elapsed time вызывает оценку прогресса, не автоматическую отмену ([S]:60–65).

## Квоты и маршрутизация: переносим готовую семантику

Реальный источник уже есть: `make -s agent-capacity FORMAT=json` запускает
`tools/agents/agent_capacity.py` ([Q], [QC]). Он собирает quota windows/reset,
**не список моделей**; capabilities даёт T3. Это advisory локальных подписок
оператора, не Fleet-managed worker credentials и не продуктовый scheduler.
В рамках salvage команда не запускалась и доступность живых квот не проверялась.

Переносимые правила:

1. Проверять snapshot перед новой волной назначений, включая provider директора.
   Возраст брать из `quota.observed_at`, не `generated_at` отчёта. В Fleet
   наблюдение ≤5 минут переиспользуется для всей волны ([D]:96–114).
2. Соблюдать source cache/backoff/`Retry-After`; не делать запрос на каждого child
   и не заводить polling только ради свежести.
3. `unknown`/`unavailable`/ошибка/пустой stdout — нет данных, не нулевая и не
   безлимитная квота. Freshness `last_known` не выдавать за live.
4. Отсутствие advisory snapshot само по себе не блокирует работу и PR:
   стандартный выбор по сложности, capabilities, разрешению пользователя и
   inherited options сохраняется ([Q]:10–17). Подтверждённая нехватка ёмкости
   влияет на темп/число назначений, но не отменяет quality gate.
5. Нельзя вывести `ordinary_usage_allowed` из процентов; только provider value
   `true/false/null`. Model-specific pools не объединять в общую квоту.
6. Нет принятого правила «резерв 15/5», автоматического model switch или paid
   fallback. Конкретная стратегия должна быть конфигом/решением, а не домыслом.
7. Snapshot не содержит секретов, аккаунтов или сырых provider errors.
   Adapter в фабрике принимает нормализованный контракт, не копии credentials.

Подходящий следующий шаг — переносимый command-backed capacity source,
возвращающий JSON schema/status/freshness и ограниченный timeout. Сначала можно
вызывать существующую команду из настроенного Fleet checkout; не копировать
в фабрику 2700 строк provider integrations и не делать этот checkout её
неявной обязательной зависимостью. Упаковка общего standalone инструмента —
отдельная итерация. Документ источника не обещает стабильность недокументированных
provider endpoints ([Q]:32–36).

## Declarative skeleton: что работает уже сейчас

Следующий YAML — **совместимый с текущей schema v1 фрагмент** для `roles` и
`processes`, не полный конфиг. Он добавляется к существующим `version`,
`projects`, `profiles.default`, роли `coordinator` и `topology` из
`examples/factory.yaml`. Терминал `technical_ready` означает окончание только
технического подпроцесса, а не приёмку человеком, merge или поставку.

```yaml
roles:
  worker:
    profile: default
    permissions: [assignment.claim, work.submit, check.record, context.get, task.stop]
  tester:
    profile: default
    permissions: [assignment.claim, check.record, context.get, task.stop]
  reviewer:
    profile: default
    permissions: [assignment.claim, review.record, context.get, task.stop]
  verifier:
    profile: default
    permissions: [assignment.claim, acceptance.record, context.get, task.stop]
processes:
  delivery_candidate:
    initial: implementation
    stages:
      implementation:
        role: worker
        transitions:
          candidate: {to: testing, requires: [work]}
      testing:
        role: tester
        transitions:
          verified: {to: review, requires: [work, check]}
          rework: {to: implementation, requires: []}
      review:
        role: reviewer
        transitions:
          approved: {to: control_check, requires: [review]}
          rework: {to: implementation, requires: []}
      control_check:
        role: verifier
        transitions:
          ready: {to: technical_ready, requires: [work, check, review, acceptance]}
          rework: {to: implementation, requires: []}
      technical_ready:
        role: null
        transitions: {}
```

Mapping: `implementation` — [I]; `testing` — [T]; `review/rework` — [R];
`control_check` — делегированная техническая часть [D]:160–166 с нашей лёгкой
ролью координатора. Подготовка scope — отдельный вход по [A], не обязательная
нулевая стадия каждого исправления.

Ограничения этого runnable subset: `check` не различает dev/self-test и
independent testing, отсутствие `tester == author` движок ещё не запрещает;
`acceptance` — агентное техническое заявление, не человеческое принятие;
review findings не представлены отдельными сущностями. Поэтому этот пример
**не реализует все gates Fleet**, хотя валиден для текущей schema.

Следующий фрагмент — **концептуальный policy overlay, НЕ поддерживаемые
поля config v1**; его нельзя добавлять в рабочий YAML до расширения schema:

```yaml
policy_proposal:
  assignment:
    require: [scope_ref, outcomes, authority, resource_owners, stop_condition]
  verification:
    identity: [repository, base_sha, head_sha, build, config, run_id]
    independent: [tester_from_author, reviewer_from_author]
    findings: [evidence, owner, disposition, independent_recheck]
    final_review_profile_class: final-review
  decisions:
    human_acceptance: {bind_to: [scope, behavior_revision]}
    merge: {require: [human_acceptance, current_gates, expected_head]}
    release: {require_separate_grant: [environment, revision, operation]}
  capacity:
    mode: advisory
    fresh_for_seconds: 300
    missing: conservative-standard-routing
    preserve: [user_selected_profile, inherited_options, source_backoff]
```

Эти proposed fields переводят [D], [R], [Q], [L] в данные. Они не являются
выданными полномочиями и не включают новый автоматический orchestrator.

## Gap mapping и небольшие итерации

| Уже есть в baseline | Чего не хватает для переноса |
| --- | --- |
| `roles.profile/tools`, stages/transitions, project context pointers | Role standard prompts, selected project contracts и self-contained `context-get`; сейчас это отдельная текущая итерация |
| `task.create(title,project,process)` | Scope/outcome contract и provenance принятого запроса, без выбора внешнего источника задач |
| Atomic claim, actor ownership, task version, activation и stop/resume | Write/resource ownership; время/stop condition назначения; structured dependency с owner/operation/signal |
| Work/check/review/acceptance на revision; reviewer session ≠ work author | Typed test/live/CI evidence с build/config/run identity; tester independence; explicit finding/recheck lifecycle |
| `acceptance.record` от специалиста | Отдельный human decision record; технический успех не должен открывать merge grant |
| Durable launch intents и T3 thread bindings | Политики selection/profile/capacity и короткий bootstrap; автоматический T3 adapter не нужен |
| `capacity.snapshot` с `unknown` | Command-backed advisory source, freshness/backoff и topology-fit routing explanation |
| Audit и persisted state | Readiness по outcome/criterion, сохранённые decisions, operation receipts/reconciliation; PR остаётся представлением |

Рекомендуемый порядок после текущего `context-get`:

1. **Scope + assignment contract:** добавить структурированные refs/outcomes,
   authority/owners/stop condition; стандартные prompts получают их через harness.
2. **Capacity policy:** подключить advisory command source и объяснимую проверку
   свежести перед волной, без scheduler/polling/автопереключения аккаунтов.
3. **Verification loop:** findings/recheck и typed evidence, независимость tester,
   invalidation на новую revision/config; затем readiness по исходным outcomes.
4. **Human boundary:** technical-ready → human decision → разрешённая финализация;
   merge/release capabilities с отдельными grants и expected-revision guards.
5. **Recovery/resources:** operation reconciliation, resource ownership и bounded
   observers, когда появится реальная потребность; T3 остаётся runtime.

Проверочные сценарии уже подсказаны [TC-DIRECTOR]: ownership conflict, false Done,
finding loop, stale evidence, неизвестный исход, pause с поздним событием,
непринятый результат, alert без recovery grant. Переносить их как тестируемые
инварианты harness, а не как дополнительные страницы обязательного чтения.

## Что оставляем проектным и что ещё не решено

Fleet-specific: сервисы/DB/proto/NATS/WS, полный ADR corpus и CI-baseline protocol,
конкретные Make targets, PR review scores/weights и labels техдолга, PROD access,
Actions/Ansible/SSH observability и точный probe/пятиминутное окно. Абстракции
«проверенный revision», «owning contract», «отдельный grant», «независимое
evidence» универсальны; их конкретные реализации выбирает конфиг проекта.

В Fleet абсолютные coverage thresholds уже retired, действует non-regression
точного baseline ([P]:91–99). В `project-24-7` пользователь отдельно установил
100% всех четырёх метрик и JSCPD 0 duplication / 0 dead-code: это требование
сохраняется, исходная Fleet policy его не ослабляет.

Не переносим deprecated implementation plans/TASK-N как readiness gate [A],
старого duty-agent из имени utility-observer [U] и retired remediation runbooks
как действующую стадию разработки. Документы/accepted ideas — нормы или intent,
не доказательство выполнения всех behavioural TC. Эти TC в salvage не запускались.

Остаётся выбрать при реализации: минимальный scope/evidence schema; представление
human decision с подтверждаемым источником; profile classes для каждого проекта;
command-source packaging/доверенный запуск; какие optional release policies нужны
первым целевым проектам. Это пробелы будущей конфигурации, не блокеры извлечения
схемы. Источник входящих задач и автоматический T3 API-клиент этим отчётом не выбираются.

[S]: https://github.com/maddevsio/enji-fleet/blob/4753f0562012725bb7a9b4446c2d6cae9a49d3dc/.agents/skills/fleet-director/SKILL.md
[D]: https://github.com/maddevsio/enji-fleet/blob/4753f0562012725bb7a9b4446c2d6cae9a49d3dc/docs/workflows/director.md
[P]: https://github.com/maddevsio/enji-fleet/blob/4753f0562012725bb7a9b4446c2d6cae9a49d3dc/docs/workflows/development.md
[I]: https://github.com/maddevsio/enji-fleet/blob/4753f0562012725bb7a9b4446c2d6cae9a49d3dc/docs/workflows/implementation.md
[T]: https://github.com/maddevsio/enji-fleet/blob/4753f0562012725bb7a9b4446c2d6cae9a49d3dc/docs/workflows/testing-acceptance.md
[R]: https://github.com/maddevsio/enji-fleet/blob/4753f0562012725bb7a9b4446c2d6cae9a49d3dc/docs/workflows/review.md
[A]: https://github.com/maddevsio/enji-fleet/blob/4753f0562012725bb7a9b4446c2d6cae9a49d3dc/docs/workflows/idea-readiness.md
[F]: https://github.com/maddevsio/enji-fleet/blob/4753f0562012725bb7a9b4446c2d6cae9a49d3dc/docs/workflows/tech-debt.md
[U]: https://github.com/maddevsio/enji-fleet/blob/4753f0562012725bb7a9b4446c2d6cae9a49d3dc/docs/workflows/utility-observer.md
[L]: https://github.com/maddevsio/enji-fleet/blob/4753f0562012725bb7a9b4446c2d6cae9a49d3dc/docs/workflows/release-observation.md
[Q]: https://github.com/maddevsio/enji-fleet/blob/4753f0562012725bb7a9b4446c2d6cae9a49d3dc/docs/guides/agent-capacity.md
[QC]: https://github.com/maddevsio/enji-fleet/blob/4753f0562012725bb7a9b4446c2d6cae9a49d3dc/tools/agents/agent_capacity.py
[TC-DIRECTOR]: https://github.com/maddevsio/enji-fleet/blob/4753f0562012725bb7a9b4446c2d6cae9a49d3dc/docs/test-cases/director-sdlc-harness.md
