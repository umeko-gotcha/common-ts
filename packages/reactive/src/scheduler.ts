import { ReactiveError, ReactiveAggregateError } from "./exception.js";
import type { Observer } from "./runtime.js";


/**
 * スケジュールを行う
 */
const [schedule, flush] = (() => {

    const scheduleSet: Set<Observer> = new Set();
    let isSchedule: boolean = false;

    /**
     * 処理したい対象をスケジュールする
     * @param observer タスクとして積みたい処理を持つObserver
     */
    const schedule = (observer: Observer) => {
        scheduleSet.add(observer);
    }

    /**
     * たまっているタスクを実行する
     */
    const flush = () => {
        // 実行後にscheduleされているものは削除されること
        // 実行中にscheduleを変更されてもscheduleのループ自体には影響が出ないこと
        // タスクに積まれていないなら処理しない
        if(isSchedule) {
            return;
        }

        // flushが多重に実行しないように設定しておく
        isSchedule = true;

        // スケジュール本体でループする
        // 存在するならループ開始 → 内部でまずスケジュール本体を空にする
        // スケジュールの処理で再度スケジュールする処理があるなら別のループとして処理
        // もしかしたら無限ループの可能性あり ← 例外で伝える
        let count = 0;
        try {
            const errors: unknown[] = [];
            while(scheduleSet.size !== 0) {

                // 例えば100回以上countが回っていたら無限ループ扱いとか
                if(count > 100) {
                    throw new ReactiveError("無限ループの可能性があります。");
                }
                count = count + 1;

                // 実行するスケジュールをコピーしてから本体を消去する
                const copy = Array.from(scheduleSet);
                scheduleSet.clear();

                // スケジュールに積まれていたタスクを実行する
                for (const observer of copy) {
                    // 実行単位で例外の検証を行う
                    try {
                        observer.run();
                    } catch(e: unknown) {
                        // もし実行中に例外が発生したらそのことを一時的に溜めておく
                        // 例外を発生させる可能性があるのはEffect.runとComputed.getなので
                        // そこは正しく動く必要がある
                        errors.push(e);
                    }
                }
            }
            if(errors.length > 0) {
                throw new ReactiveAggregateError(errors, "値の更新中に例外が発生しました");
            }
        } finally {
            // 途中で例外が発生しループが強制終了した場合はタスクを空にする
            // （正しく動いていたらループは空になっているはずだから）
            scheduleSet.clear();
            isSchedule = false;
        }
    }

    return [schedule, flush];
})();



export { schedule, flush }