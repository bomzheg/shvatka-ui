import {EffectRoute} from "../domain/game.models";
import {AppIcon, IconTag} from "../ui/icons";

/** Where an effect leads a team, or undefined if it leads nowhere. */
export function routeTag(effect: EffectRoute): IconTag | undefined {
  const targets = effect.next_level ?? [];
  // the play api numbers levels from zero, a scenario names them
  const levels = targets.map(level => typeof level === "number" ? level + 1 : level).join(", ");

  if (!effect.level_up) {
    return levels
      ? {icon: AppIcon.jump, text: `открывает ${levels}, текущий уровень остаётся`}
      : undefined;
  }
  if (!effect.next_level) {
    return {icon: AppIcon.levelUp, text: "переход на следующий уровень"};
  }
  if (!levels) {
    return {icon: AppIcon.levelUp, text: "переход к финишу"};
  }
  return {icon: AppIcon.jump, text: `переход на ${targets.length > 1 ? "уровни" : "уровень"} ${levels}`};
}
