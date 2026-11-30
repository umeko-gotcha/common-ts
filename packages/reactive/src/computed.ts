import type { Observer, Owner } from "./runtime.js";
import { currentObserver, currentOwner, cleanUp, disposeChildren, computedDepth } from "./runtime.js";






/** 
 * まだ値がないことを示すsymbol\
 * Computedの初期値に対して
 * - 未定値を持たせ遅延実行を実現するか
 * - コンストラクター関数内で初回の計算をするか
 * 
 * で未設定値を選択
 */
const UNSET = Symbol("unset");

/**
 * あるSignalもしくはComputedを利用して中間値を定義するためのComputedクラス
 */
class Computed<T> {

    // 自身より上位の依存は自分の計算要否をコントロールできること
    //  → 完全に自分でコントロールできるため不要
    // Compouted自身に依存する対象は自身で管理できること → depsで受け渡す
    // Computedを実行するかは自身の上位に決めさせないこと → notifyで定義

    static #token = Symbol();
    #subscribers: Set<Observer>;
    #callback: () => T;
    #observer: Observer;
    #isDirty: boolean;
    // #value: T;
    // undefinedにするとcallback自体がundefinedの可能性があるため専用のsymbolで定義
    #value: T | typeof UNSET = UNSET;
    #owner: Owner;
    #parentOwner: Owner | null;
    // callbackで例外が発生した場合に保持して
    #error: { value: unknown } | null = null;

    private constructor(token: symbol, callback: () => T) {
        // factoryメソッド経由以外では生成できないようにする
        if(token !== Computed.#token) {
            throw new TypeError();
        }

        // 改めてComputedの準備を行う
        this.#subscribers = new Set();
        this.#callback = callback;
        this.#observer = {
            run: () => {
                // Computedのrunは実行されないので処理しない
                // #NOTE: notifyでスケジュールされEffectでrunからgetされるので
                // 呼ばれることがない
            },
            deps: new Set(),
            isDisposed: false,
            notify: () => {
                // Signalがnotify実行時点で変更フラグが立っている
                // = すでに自分の依存対象が変更に切り替えているので処理の必要がない
                if(this.#isDirty) {
                    return;
                }
                // Signalによって呼ばれる = 変更がある前提なので
                // この時点で初回だと必ず通る
                // 以降重複した呼び出しは上のifで避ける
                this.#isDirty = true;
                // 自身の更新前に下流が（getを）実行してしまう可能性があるため
                // 下流も一度スケジュールし（一箇所に集める）実行タイミングを固定することで
                // Computed、Effectの重複とglitchを避ける
                const copy = Array.from(this.#subscribers);
                for (const subscriber of copy) {
                    subscriber.notify();
                }
            }
        }
        // 自身が誰かの子として生成されている場合は自身を追加する
        this.#owner = {
            children: new Set(),
            dispose: () => this.dispose(),
        }
        const prevOwner = currentOwner.getCurrentOwner();
        prevOwner?.children.add(this.#owner);
        this.#parentOwner = prevOwner;

        this.#isDirty = true;
    }

    static create<T>(callback: () => T): Computed<T> {
        return new Computed(Computed.#token, callback);
    }

    /**
     * 依存元の値を利用した中間値を取得する
     * @returns 計算後の値
     */
    get (): T {

        // すでに参照値が破棄されているなら以前の値を返す
        if(this.#observer.isDisposed) {

            // 未定値でない場合はそのまま返す
            if (this.#value !== UNSET) {
                return this.#value;
            }

            // Computedが計算中であることを伝えるためのカウント
            computedDepth.increment();

            // 子を所有するためにnullではなく自身が保持できるようにする
            const prevOwner = currentOwner.getCurrentOwner();
            currentOwner.setCurrentOwner(this.#owner);

            // 未定値のまま = 一度も計算されていない なので
            // 一度も計算されないまま破棄された場合は、追跡せずに1回だけ計算する
            const prevObserver = currentObserver.getCurrentObserver();
            currentObserver.setCurrentObserver(null);
            try {
                this.#value = this.#callback();
                return this.#value;
            } finally {
                // callbackで子が追加された後に自分から子を削除する
                disposeChildren(this.#owner);
                currentObserver.setCurrentObserver(prevObserver);
                currentOwner.setCurrentOwner(prevOwner);
                // 計算が完了したらカウントを戻す
                computedDepth.decrement();
            }
        }

        // 自分に依存しているものがあれば自身への依存として保持する
        // その依存を下位に渡しcleanUp時に削除できるようにする
        const observer = currentObserver.getCurrentObserver();
        if(observer) {
            this.#subscribers.add(observer);
            observer.deps.add(this.#subscribers);
        }


        // #NOTE: 下位依存の保持と下位への通達が完了してから
        // 下位への処理を行い依存関係は崩れないようにする

        // 計算終了後にエラーがある場合は下位に伝染させる
        if (!this.#isDirty && this.#error) {
            // 依存元が変わるまで同じ例外を返す
            throw this.#error.value;
        }

        // 計算済で未定ではない場合は以降の処理をしない
        if (!this.#isDirty && this.#value !== UNSET) {
            return this.#value;
        }

        // Computedが計算中であることを伝えるためのカウント
        computedDepth.increment();

        // 実行時点で自身の所有権にある参照を一旦クリアにしてから再度処理を行う
        disposeChildren(this.#owner);
        const prevOwner = currentOwner.getCurrentOwner();
        currentOwner.setCurrentOwner(this.#owner);

        // 自分に依存する対象があれば一旦受け取って自身をグローバルに登録する
        cleanUp(this.#observer);
        const prevObserver = currentObserver.getCurrentObserver();
        currentObserver.setCurrentObserver(this.#observer);
        try {
            // 依存はcallbackの中で使用されていたら登録される
            this.#value = this.#callback();
            // 問題なく計算が行えたらエラーなしの状態にする
            this.#error = null;
            return this.#value;
        } catch (error: unknown ){
            // 例外が発生した時に例外を内部で管理しておく
            this.#error = { value: error };
            throw error;
        } finally {

            // 例外の有無に関わらず計算処理は完了扱いにする
            this.#isDirty = false;

            currentObserver.setCurrentObserver(prevObserver);
            currentOwner.setCurrentOwner(prevOwner);

            // 計算が完了したらカウントを戻す
            computedDepth.decrement();
        }
    }

    /**
     * 自身の依存関係を解消し実行以降は誰からも参照されないようにする\
     * 破棄後のgetは最後に計算した値を返す。一度も計算されていなければ、追跡せずに1回だけ計算する。
     */
    dispose () {
        if(this.#observer.isDisposed) {
            return;
        }
        cleanUp(this.#observer);
        disposeChildren(this.#owner);
        // 親があれば自身を削除してから親の参照値を外す
        this.#parentOwner?.children.delete(this.#owner);
        this.#parentOwner = null;
        this.#observer.isDisposed = true;
    }
}


export { Computed }